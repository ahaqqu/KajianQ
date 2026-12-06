import type { AdminAccessRoute, AdminAccessSummary, Logger } from "@app/infra";
import { adminUnauthorized, csrfMatches, sameOrigin } from "./admin-auth";
import { readJsonBody } from "./body";
import { liveAdminRequest, recordOrRefuse, type AdminBase, type AdminContext } from "./admin-route";

/**
 * The admin write half (ADR-0064, ADR-0070), split from the read half so each stays
 * inside the agentic import cap. The order is the invariant: authenticate, require a
 * live session, require the deployment's Origin and the CSRF pair, decode the body,
 * then record the change before performing it.
 */

/** The write path's context: the parsed body plus the store and logger the handler
 * writes and reports through. */
export type AdminWriteContext<T> = {
  actor: string;
  store: AdminBase["wiring"];
  body: T;
  log: Logger;
};

/** What a write's parser returns: the validated body, or the 4xx that ends the request
 * before any audit row is written. */
export type AdminWritePlan<T> =
  | { body: T; summary: AdminAccessSummary }
  | { refuse: { status: 400 | 413 | 415; error: string; message?: string } };

/**
 * The write counterpart of {@link withAdminRead}: authenticate, require a live session,
 * require the deployment's Origin and the CSRF pair, decode the JSON body, then record
 * the change before performing it.
 *
 * The CSRF and Origin checks come before the body is read: a cross-site page cannot
 * learn how its forged body would be judged, and the two controls answer the same
 * uniform 401 as every other auth miss.
 */
export async function withAdminWrite<T>(
  c: AdminContext,
  route: AdminAccessRoute,
  parse: (body: unknown) => AdminWritePlan<T>,
): Promise<AdminWriteContext<T> | Response> {
  const base = await liveAdminRequest(c, route);
  if (base instanceof Response) return base;
  if (!sameOrigin(c)) return adminUnauthorized(c);
  if (!(await csrfMatches(c))) return adminUnauthorized(c);

  const decoded = await readJsonBody(c.req.raw, route);
  if (!decoded.success) return c.json({ error: decoded.error }, decoded.status);
  const plan = parse(decoded.value);
  if ("refuse" in plan) {
    return c.json(
      plan.refuse.message === undefined
        ? { error: plan.refuse.error }
        : { error: plan.refuse.error, message: plan.refuse.message },
      plan.refuse.status,
    );
  }

  const refused = await recordOrRefuse(c, base, route, plan.summary);
  if (refused !== null) return refused;
  return { actor: base.identity.actor, store: base.wiring, body: plan.body, log: base.logger };
}
