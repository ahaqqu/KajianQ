import { runStoreEffect, type StoreBridge } from "@app/kajianq-domain";
import {
  applyRoleChains,
  loadProviderConfig,
  roleChainsFromAssignments,
  type ModelRoleAssignment,
  type Logger,
  type ProviderConfig,
  type RagStore,
} from "@app/infra";
import { ChatConfigError, createRagStoreFromEnv } from "./chat-config";
import { buildChatWiring, type ChatWiring } from "./chat-wiring-build";
export { authGuard } from "./auth";
// Re-exported so the chat route keeps its import count within the agentic cap.
export { answerFramesFor, rehydrateTranscript } from "./chat-citations";
export { chunkFetcher, narratorFetcher, traceRefused } from "./chat-trace";
export {
  CHAT_SERVING_ROLES,
  createProvidersFromEnv,
  REVIEWER_RETRY_SCHEDULE,
  type ChatProviders,
} from "./chat-providers";
// The build entry stays importable from this module: every route and test names one
// wiring module, and the split is an internal file-size concern.
export { buildChatWiring, type ChatWiringOptions, type ChatWiring } from "./chat-wiring-build";
export {
  ChatConfigError,
  createRagStoreFromEnv,
  parseCallerPriorityK,
  parseChainEvidenceChainCap,
  parseChainEvidenceChildCap,
  parseLabelLookupCap,
  parseNeighbourCap,
  parseNeighbourRadius,
  parseScopeExpansionCap,
} from "./chat-config";

/**
 * Env-bound wiring for the chat route: the one place the Worker's bindings become
 * seams. Route handlers read `RagStore`/`Provider`, never `env.*`.
 */

/**
 * The store-seam bridge: run one Effect-signatured store call to a promise, kept in
 * the wiring so handlers hold plain promise-shaped helpers only.
 */
export function storeBridge(_store: RagStore): StoreBridge {
  return (effect) => runStoreEffect(effect);
}

/**
 * The store-only wiring the auth and feedback routes need: a store plus its bridge,
 * with no provider roles resolved. Session minting and self-deletion must not be
 * gated on an unrelated LLM role — a rotated reviewer key would take down minting
 * and erasure — so the reviewer-mandatory check stays on `buildChatWiring`.
 */
export type StoreWiring = {
  fullStore: RagStore;
  runStore: StoreBridge;
};

export function buildStoreWiring(env: { DATABASE_URL?: string }): StoreWiring {
  const store = createRagStoreFromEnv(env);
  return { fullStore: store, runStore: storeBridge(store) };
}

/** The catalog defaults, or the deployment's stored assignment applied over them. An
 * empty assignment is not "no models": it is the catalog's own chains, which is what
 * a fresh deployment and a reset both serve. */
export async function loadEffectiveProviderConfig(
  listAssignments: () => Promise<readonly ModelRoleAssignment[]>,
): Promise<ProviderConfig> {
  const rows = await listAssignments();
  if (rows.length === 0) return loadProviderConfig();
  return applyRoleChains(loadProviderConfig(), roleChainsFromAssignments(rows));
}

/**
 * The serving path's wiring: open the store, read the deployment's assignment through
 * it, then build the providers from that effective config. The request path calls this
 * per request, so an assignment saved by the admin takes effect in every instance on
 * its next request without a restart or an in-process cache that could disagree with
 * another instance.
 */
export async function buildChatWiringForStore(
  env: Record<string, string | undefined>,
  store: RagStore,
  logger?: Logger,
): Promise<ChatWiring> {
  const config = await loadEffectiveProviderConfig(() =>
    runStoreEffect(store.listModelRoleAssignments()),
  );
  return buildChatWiring(env, {
    config,
    store,
    ...(logger !== undefined
      ? {
          onReviewerProviderFailure: (failure) =>
            logger.warn("chat.reviewer_provider_failure", {
              kind: failure.kind,
              error: failure.message,
            }),
        }
      : {}),
  });
}

/** The entry for a caller that has no store yet: open one, then resolve. The serving
 * route uses `buildChatWiringForStore` instead, so authentication happens before the
 * assignment is read. */
export async function buildChatWiringFromEnv(
  env: Record<string, string | undefined>,
): Promise<ChatWiring> {
  return buildChatWiringForStore(env, createRagStoreFromEnv(env));
}

/**
 * The one place the wiring-to-503 posture lives: a typed `ChatConfigError` means
 * "not configured in this environment" and becomes a 503 with the route's own error
 * code; anything else rethrows to the app's typed error handler with its cause logged.
 */
export function wiringOr503<W>(
  build: () => W,
  logger: Logger,
  errorCode: string,
): { wiring: W } | { response: Response } {
  try {
    return { wiring: build() };
  } catch (err) {
    if (err instanceof ChatConfigError) {
      logger.warn("wiring.not_configured", { errorCode, missing: err.missing ?? "unknown" });
      return { response: Response.json({ error: errorCode }, { status: 503 }) };
    }
    throw err;
  }
}

/** The async sibling of `wiringOr503`, for a wiring that reads the store before it can
 * build (the assignment read). Same contract: a typed `ChatConfigError` is a 503,
 * anything else rethrows. */
export async function wiringOr503Async<W>(
  build: () => Promise<W>,
  logger: Logger,
  errorCode: string,
): Promise<{ wiring: W } | { response: Response }> {
  try {
    return { wiring: await build() };
  } catch (err) {
    if (err instanceof ChatConfigError) {
      logger.warn("wiring.not_configured", { errorCode, missing: err.missing ?? "unknown" });
      return { response: Response.json({ error: errorCode }, { status: 503 }) };
    }
    throw err;
  }
}

/**
 * The SSE frame wire format the eval harness consumes (meta/delta/done).
 *
 * Multi-line data MUST be emitted as one `data:` line per line: a raw newline inside
 * a `data:` payload produces a blank line, which terminates the frame and drops the
 * remainder — the path an appended rule hits, so this is load-bearing.
 */
export function sseFrame(event: string, data: string): string {
  const lines = data.split("\n").map((line) => `data: ${line}`);
  return `event: ${event}\n${lines.join("\n")}\n\n`;
}
