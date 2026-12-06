import {
  assignmentRowsOf,
  parseModelConfigUpdate,
  readAdminModelConfig,
} from "../lib/admin-model-config";
import { parseModelTestRequest, probeModelCandidate, stringEnvOf } from "../lib/model-probe";
import { withAdminRead } from "../lib/admin-route";
import { withAdminWrite } from "../lib/admin-write";
import { newRouter, type ApiContext } from "../lib/guard";

/**
 * GET/PUT/DELETE /v1/admin/model-config — the per-role provider and model switch
 * (ADR-0070).
 *
 * A read returns every serving role's effective chain, its catalog default, and the
 * catalog an operator may choose from. A write validates the chains against that same
 * catalog and replaces the deployment's assignment; the next chat request in any
 * instance resolves the new chains. A delete writes the empty assignment, which is the
 * catalog defaults — the rollback, and the state a fresh deployment serves.
 *
 * The catalog is not editable here: vendor terms, prices, model ids and the
 * personal-data allowlist are reviewed config, so the surface only chooses among them.
 * That is also why the write can be a safe capability: the operator cannot point a role
 * at a vendor nobody vetted.
 *
 * Every write is CSRF-checked, Origin-checked and audited like every other admin
 * change; the audit summary names the roles and whether the write reset them, never
 * chat content.
 */
export const adminModelConfigRoutes = newRouter()
  .get("/model-config", async (c): Promise<Response> => {
    const context = await withAdminRead(c, "model_config.read", () => ({
      summary: { textSearch: false },
      read: undefined,
    }));
    if (context instanceof Response) return context;
    return respondWithConfig(c, context.store);
  })
  .put("/model-config", async (c): Promise<Response> => {
    const context = await withAdminWrite(c, "model_config.write", (body) => {
      const plan = parseModelConfigUpdate(body);
      if (!plan.ok) {
        return {
          refuse: {
            status: 400,
            error: "invalid_request" as const,
            ...(plan.message === undefined ? {} : { message: plan.message }),
          },
        };
      }
      return {
        body: plan.chains,
        summary: { textSearch: false, modelRoles: Object.keys(plan.chains).sort() },
      };
    });
    if (context instanceof Response) return context;
    try {
      await context.store.runStore(
        context.store.fullStore.replaceModelRoleAssignments(assignmentRowsOf(context.body)),
      );
    } catch (err) {
      context.log.error("admin.model_config_write_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      return c.json({ error: "model_config_unavailable" }, 503);
    }
    return respondWithConfig(c, context.store);
  })
  .post("/model-config/test", async (c): Promise<Response> => {
    const context = await withAdminWrite(c, "model_config.test", (body) => {
      const plan = parseModelTestRequest(body);
      if (!plan.ok) {
        return {
          refuse: { status: 400, error: "invalid_request" as const, message: plan.message },
        };
      }
      return {
        body: plan.request,
        summary: {
          textSearch: false,
          testedRole: plan.request.role,
          testedProvider: plan.request.provider,
          testedModel: plan.request.modelId,
        },
      };
    });
    if (context instanceof Response) return context;
    const result = await probeModelCandidate(context.body, stringEnvOf(c.env));
    context.log.info("admin.model_test", {
      role: context.body.role,
      provider: result.provider,
      modelId: result.modelId,
      ok: result.ok,
      latencyMs: result.latencyMs,
      costMicroUsd: result.costMicroUsd ?? 0,
    });
    return c.json(result);
  })
  .delete("/model-config", async (c): Promise<Response> => {
    const context = await withAdminWrite(c, "model_config.write", () => ({
      body: undefined,
      summary: { textSearch: false, resetAssignment: true },
    }));
    if (context instanceof Response) return context;
    try {
      await context.store.runStore(context.store.fullStore.replaceModelRoleAssignments([]));
    } catch (err) {
      context.log.error("admin.model_config_reset_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      return c.json({ error: "model_config_unavailable" }, 503);
    }
    return respondWithConfig(c, context.store);
  });

/** Read the effective config through the same loader the chat path uses, then render
 * the payload. A config fault and a store that cannot answer are both "this page
 * cannot show a truthful assignment": neither may render a picker built from a
 * half-applied one, so both answer the same 503. */
async function respondWithConfig(
  c: ApiContext,
  store: Parameters<typeof readAdminModelConfig>[0],
): Promise<Response> {
  try {
    return c.json(await readAdminModelConfig(store, c.env));
  } catch (err) {
    c.get("ctx")?.logger.error("admin.model_config_unreadable", {
      error: err instanceof Error ? err.message : String(err),
    });
    return c.json({ error: "model_config_unavailable" }, 503);
  }
}
