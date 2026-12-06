import { Effect } from "effect";
import * as v from "valibot";
import {
  AdminModelTestRequestSchema,
  type AdminModelTestRequest,
  type AdminModelTestResult,
} from "@app/contracts";
import {
  applyRoleChains,
  loadProviderConfig,
  ProviderConfigError,
  resolveDecider,
  resolveRole,
} from "@app/infra";
import { ProviderError } from "@app/rag-core";

/**
 * The Models tab's Test button (ADR-0070): one bounded, synthetic call to the exact
 * provider and model a candidate names, so an operator knows it answers before saving
 * it. The prompt is fixed and carries no user data, the output is capped, and the call
 * is audited — it is an operator diagnostic, not an answer path, so it writes no
 * answer trace.
 *
 * A provider-side failure is a result (`ok: false` with the reason), not an HTTP
 * error: the question was "does this work?", and "no, because the key is absent" is a
 * useful answer. The catalog is the only source of candidates, so a test cannot reach
 * a vendor or model the register has not reviewed.
 */

/** Long enough for a cold vendor, short enough that a dead endpoint reports a
 * transport failure instead of holding the page open. */
const PROBE_TIMEOUT_MS = 20_000;
const CHAT_PROBE = "Reply with the single word OK.";
const EMBED_PROBE = "kajianq provider probe";
const DECISION_PROBE = "This text is a connectivity check.";
const MAX_TEXT_CHARS = 240;

export type ModelTestPlan =
  | { ok: true; request: AdminModelTestRequest }
  | { ok: false; message: string };

/** Validate the body before the write seam records it: an operation is audited only
 * once it names a real role and candidate. */
export function parseModelTestRequest(body: unknown): ModelTestPlan {
  const parsed = v.safeParse(AdminModelTestRequestSchema, body);
  return parsed.success
    ? { ok: true, request: parsed.output }
    : { ok: false, message: "The test request needs a role, a provider and a model id." };
}

/** The string-valued bindings only: the probe resolves keys, not transports. */
export function stringEnvOf(bindings: object): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(bindings).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

export async function probeModelCandidate(
  request: AdminModelTestRequest,
  env: Record<string, string | undefined>,
): Promise<AdminModelTestResult> {
  const startedAt = Date.now();
  const result = (
    fields: Pick<AdminModelTestResult, "ok"> &
      Partial<Pick<AdminModelTestResult, "detail" | "error" | "costMicroUsd">>,
  ): AdminModelTestResult => ({
    provider: request.provider,
    modelId: request.modelId,
    latencyMs: Date.now() - startedAt,
    ...fields,
  });
  const fail = (error: string): AdminModelTestResult => result({ ok: false, error: clip(error) });

  const config = loadProviderConfig();
  const declared = config.roles[request.role];
  if (declared === undefined || (declared.kind ?? "serving") !== "serving") {
    return fail(`"${request.role}" is not a serving role this surface may test.`);
  }

  let narrowed;
  try {
    narrowed = applyRoleChains(config, {
      [request.role]: [`${request.provider}:${request.modelId}`],
    });
  } catch (err) {
    return fail(err instanceof ProviderConfigError ? err.message : messageOf(err));
  }
  const model = narrowed.vendors[request.provider]?.models[request.modelId];
  if (model === undefined) {
    return fail(`"${request.provider}:${request.modelId}" is not in the catalog.`);
  }

  const capability = declared.capability ?? "chat";
  if (capability === "chat" || capability === "embed") {
    const resolved = resolveRole(narrowed, request.role, { env, timeoutMs: PROBE_TIMEOUT_MS });
    if (resolved.missingKeys.length > 0) return fail(missingKey(resolved.missingKeys));
    try {
      if (capability === "embed") {
        const embedded = await Effect.runPromise(
          // No `dimensions` request: the corpus's model returns its native width, and
          // the check below compares that width with the catalog's.
          resolved.provider.embed({ texts: [EMBED_PROBE], personalData: false }),
        );
        const width = embedded.vectors[0]?.length ?? 0;
        if (model.dimensions !== undefined && width !== model.dimensions) {
          return fail(
            `The model returned ${width} dimensions; the catalog says ${model.dimensions}.`,
          );
        }
        return result({
          ok: true,
          detail: `${width} dimensions`,
          costMicroUsd: embedded.cost.costMicroUsd,
        });
      }
      const generated = await Effect.runPromise(
        resolved.provider.generate({
          turns: [{ role: "user", content: CHAT_PROBE }],
          options: { max_tokens: 8, temperature: 0 },
          personalData: false,
        }),
      );
      return result({
        ok: true,
        detail: clip(generated.text) || "answered",
        costMicroUsd: generated.cost.costMicroUsd,
      });
    } catch (err) {
      return fail(describeFailure(err));
    }
  }

  const resolved = resolveDecider(narrowed, request.role, {
    env,
    timeoutMs: PROBE_TIMEOUT_MS,
    personalData: false,
  });
  if (resolved.missingKeys.length > 0) return fail(missingKey(resolved.missingKeys));
  const first = resolved.deciders[0];
  if (first === undefined) return fail(`"${request.role}" has no usable decision wire.`);
  try {
    const decided = await Effect.runPromise(
      first.decider.decide({
        state: DECISION_PROBE,
        personalData: false,
        questions: {
          probe: { type: "noul", instructions: "Is this state a connectivity check?" },
        },
      }),
    );
    const answers = Object.keys(decided.answers).length;
    return result({
      ok: true,
      detail: `${answers} ${answers === 1 ? "answer" : "answers"}`,
      costMicroUsd: decided.cost.costMicroUsd,
    });
  } catch (err) {
    return fail(describeFailure(err));
  }
}

function missingKey(names: readonly string[]): string {
  return `The key ${names.join(", ")} is not set on this server.`;
}

function describeFailure(err: unknown): string {
  return err instanceof ProviderError ? `${err.kind}: ${err.message}` : messageOf(err);
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function clip(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > MAX_TEXT_CHARS ? `${oneLine.slice(0, MAX_TEXT_CHARS - 1)}…` : oneLine;
}
