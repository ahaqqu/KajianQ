import {
  runStoreEffect,
  withReviewerFailureReport,
  type StoreBridge,
  type ReviewerProviderFailure,
} from "@app/kajianq-domain";
import { loadProviderConfig, type ProviderConfig, type RagStore } from "@app/infra";
import {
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
import { createProvidersFromEnv } from "./chat-providers";

/**
 * Build the chat wiring from the Worker bindings: resolve the provider roles, require a
 * reviewer, then assemble the pipeline deps with every retriever knob stated. Kept
 * beside — not inside — the store half so a config change and a store change are
 * reviewed separately.
 */

export type ChatWiring = {
  pipeline: Omit<
    import("@app/kajianq-domain").ChatPipelineDeps,
    "language" | "history" | "onDelta"
  >;
  fullStore: RagStore;
  runStore: StoreBridge;
};

/**
 * `T` with every key `Shape` does not declare turned into `never`: the exactness check an
 * object literal's excess-property check does not give once a spread introduces the key.
 */
type NoExtraKeys<T, Shape> = T & Record<Exclude<keyof T, keyof Shape>, never>;

/**
 * The retriever knobs serving must state. `Required` drops each optionality while keeping
 * `| undefined` — a stated value meaning the retriever's own default — so every knob the
 * deps carry, and any the retriever gains, is a compile error here when dropped by leaving
 * the key out, while a box that binds none of them still runs the defaults.
 */
type ServingRetrieval = Required<ChatWiring["pipeline"]["retrieval"]>;

/** The serving retrieval bag, exact: a key `ServingRetrieval` does not declare, including
 * one a spread smuggles in, must not compile beside a bag no stage reads. */
function servingRetrieval<T extends ServingRetrieval>(
  bag: NoExtraKeys<T, ServingRetrieval>,
): ServingRetrieval {
  return bag;
}

/** The pipeline bag, exact for the same reason: a key the pipeline deps do not declare must
 * not arrive through a spread and sit there configured-looking and unread. */
function pipelineBag<T extends ChatWiring["pipeline"]>(
  deps: NoExtraKeys<T, ChatWiring["pipeline"]>,
): ChatWiring["pipeline"] {
  return deps;
}

/**
 * Build the chat wiring from the Worker bindings. Throws (config-class) when the
 * store is not configured or the reviewer role has no keyed candidate.
 */
export type ChatWiringOptions = {
  /** The effective config — the catalog with the deployment's assignment applied.
   * Defaults to the catalog's own chains, which is what a test or a CLI wants. */
  config?: ProviderConfig;
  /** Reuse a store the caller already built (the request path reads the assignment
   * through it before wiring). Defaults to one built from `env`. */
  store?: RagStore;
  /** Ops sink for a failed reviewer provider call; the stage still turns the
   * failure into the product refusal, so this only keeps it visible in logs. */
  onReviewerProviderFailure?: (failure: ReviewerProviderFailure) => void;
};

export function buildChatWiring(
  env: Record<string, string | undefined>,
  opts: ChatWiringOptions = {},
): ChatWiring {
  const providers = createProvidersFromEnv(env, opts.config ?? loadProviderConfig());
  // One bridge for the pipeline and the caller: both are the same Effect→promise seam.
  const bridge: StoreBridge = (effect) => runStoreEffect(effect);
  if (providers.reviewer === null) {
    // An unreviewed answer is not a lesser answer, it is an unverified one: fail
    // closed. Checked before the store is constructed so the config error is
    // reported as a config error.
    throw new ChatConfigError(
      "chat route: reviewer role has no keyed candidate — the cross-vendor faithfulness check is mandatory",
      providers.missingKeys.join(", ") || "reviewer",
    );
  }
  const store = opts.store ?? createRagStoreFromEnv(env);
  const reviewerProvider =
    opts.onReviewerProviderFailure === undefined
      ? providers.reviewer
      : withReviewerFailureReport(providers.reviewer, opts.onReviewerProviderFailure);
  // Every retriever knob, stated at once: `undefined` is the retriever's own default, so a
  // box that binds none of them behaves as it always did, while `0` is a real value (it
  // disables its arm) and a negative or malformed value never reaches the deps — the
  // parsers raise a typed config failure instead.
  const retrieval = servingRetrieval({
    // The deps type carries `limit`, but serving binds no variable to it: stating
    // `undefined` keeps the bag exact — every knob is stated, and an absent binding is the
    // retriever's own default rather than a key the composition root forgot.
    limit: undefined,
    scopeExpansionCap: parseScopeExpansionCap(env["SCOPE_EXPANSION_CAP"]),
    neighbourRadius: parseNeighbourRadius(env["NEIGHBOUR_EXPANSION_RADIUS"]),
    neighbourCap: parseNeighbourCap(env["NEIGHBOUR_EXPANSION_CAP"]),
    labelLookupCap: parseLabelLookupCap(env["LABEL_LOOKUP_CAP"]),
    callerPriorityK: parseCallerPriorityK(env["CALLER_PRIORITY_K"]),
    chainEvidenceChildCap: parseChainEvidenceChildCap(env["CHAIN_EVIDENCE_CHILD_CAP"]),
    chainEvidenceChainCap: parseChainEvidenceChainCap(env["CHAIN_EVIDENCE_CHAIN_CAP"]),
  });
  return {
    pipeline: pipelineBag({
      routerProvider: providers.router,
      generatorProvider: providers.generator,
      reviewerProvider,
      reviewerDecider: providers.decider,
      // One serving role, two adoptions: the retrieval rerank consumes the same
      // keyed decider as the reviewer pre-gate (ADR-0042).
      rerankDecider: providers.decider,
      embedder: providers.embedder,
      store,
      bridge,
      retrieval,
    }),
    fullStore: store,
    runStore: bridge,
  };
}
