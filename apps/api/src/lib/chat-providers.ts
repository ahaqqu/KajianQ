import type { Decider, Provider } from "@app/rag-core";
import {
  loadProviderConfig,
  perKindRetrySchedule,
  resolveDecider,
  resolveRole,
  type ProviderConfig,
} from "@app/infra";
import { decisionBenchRunPin } from "@app/kajianq-domain";

/**
 * The chat composition root's provider roles, split out of the wiring so the store
 * half and the provider half each stay inside the agentic file cap. Resolution is a
 * pure function of (config, env); nothing here reads the store.
 */

/**
 * The provider roles the chat composition root resolves: a new serving role is
 * declared here, and bench-only roles are deliberately absent.
 */
export const CHAT_SERVING_ROLES = [
  "cheap",
  "generator",
  "reviewer",
  "embedder",
  "decision",
] as const;

/**
 * The reviewer is the final gate of an interactive request: a transport or
 * server failure refuses the draft text instead of retrying the request timeout
 * for another full wait. The call is wired to one candidate whatever the role's
 * assigned chain length, so the total wait cannot multiply with candidates;
 * rate-limit retries stay (they return immediately and back off briefly).
 */
export const REVIEWER_RETRY_SCHEDULE = perKindRetrySchedule("500 millis", "50 millis", {
  faultRetries: 0,
});

export type ChatProviders = {
  router: Provider;
  generator: Provider;
  reviewer: Provider | null;
  /** The decision-model serving role — the reviewer's citation pre-gate and the
   * retrieval rerank share it; null when no decision candidate is keyed. Bound
   * key = active, with no enable flag. */
  decider: Decider | null;
  embedder: Provider;
  missingKeys: readonly string[];
  /** Decision candidates the personal-data posture excluded: a vendor that forbids
   * personal data may never carry the pre-gate's claim spans or the rerank's
   * question, and the filter runs before the key check, so an unkeyed candidate
   * lands here too. */
  ineligibleKeys: readonly string[];
  /** The decision role's **effective** ADR-0042 bench-adoption state: "committed"
   * only while the role declares that state AND the pin it declares is the pin of
   * the wording now shipping ("provisional" otherwise, the pending-report state
   * included). The boot posture report names it — visibility at every boot, never
   * silence. */
  benchAdoption: "provisional" | "committed";
};

function roleHasKey(
  config: ReturnType<typeof loadProviderConfig>,
  env: Record<string, string | undefined>,
  role: string,
): boolean {
  return (
    config.roles[role]?.chain.some((key) => {
      const sep = key.indexOf(":");
      const vendor = sep > 0 ? key.slice(0, sep) : key;
      const apiKeyEnv = config.vendors[vendor]?.apiKeyEnv;
      return apiKeyEnv !== undefined && env[apiKeyEnv] !== undefined;
    }) ?? false
  );
}

/**
 * Resolve the chat pipeline's provider roles from the checked-in config and the
 * Worker bindings. Roles without a keyed candidate resolve to a Provider whose
 * calls fail with a clear error — wiring never branches on key presence.
 *
 * The reviewer's absence is a *configuration* failure, not a degradation: it
 * carries the cross-vendor faithfulness check, so `buildChatWiring` raises a typed
 * `ChatConfigError` and the route answers 503.
 */
export function createProvidersFromEnv(
  env: Record<string, string | undefined>,
  // The config is a parameter (defaulting to the catalog's own chains) so resolution
  // stays a pure function of (config, env), drivable by a synthetic vendor set. Serving
  // deliberately does not read `PROVIDER_PROFILE`: the switch is the store's per-role
  // assignment (ADR-0070), and a leftover profile value must be inert here.
  config: ProviderConfig = loadProviderConfig(),
): ChatProviders {
  const missing = new Set<string>();
  const resolve = (role: string) => {
    const { provider, missingKeys } = resolveRole(config, role, { env });
    for (const key of missingKeys) missing.add(key);
    return provider;
  };
  // The reviewer's missing keys are collected even when the role resolves to
  // null, so the ops report names the key that would unblock the reviewer.
  const reviewerRole = resolveRole(config, "reviewer", {
    env,
    retrySchedule: REVIEWER_RETRY_SCHEDULE,
    maxCandidates: 1,
  });
  for (const key of reviewerRole.missingKeys) missing.add(key);
  // The pre-gate is active exactly when its key is bound: an absent key is reported for
  // ops, not treated as a config failure — the reviewer runs with or without the screen,
  // and the screen's outcome never decides delivery. `personalData: true` because its
  // claim spans are personal data.
  const decisionRole = resolveDecider(config, "decision", { env, personalData: true });
  for (const key of decisionRole.missingKeys) missing.add(key);
  const declaredAdoption = config.roles.decision?.benchAdoption ?? "provisional";
  const measuredPin = config.roles.decision?.benchPromptsSha256;
  const currentPin = decisionBenchRunPin();
  return {
    router: resolve("cheap"),
    generator: resolve("generator"),
    reviewer: roleHasKey(config, env, "reviewer") ? reviewerRole.provider : null,
    // Head-first: the eligible chain's first candidate serves, and a failure
    // does not walk the rest — the caller's fail-open path is the fallback.
    decider: decisionRole.deciders[0]?.decider ?? null,
    embedder: resolve("embedder"),
    missingKeys: [...missing],
    ineligibleKeys: decisionRole.ineligibleKeys,
    // ADR-0042's committed state belongs to the wording it was measured on: the
    // marker reports committed only while the role's current prompt identity
    // hashes to the pin the committed report carried. A wording change flips this
    // to provisional with no config edit, so the posture cannot claim a
    // measurement no committed run covers.
    benchAdoption:
      declaredAdoption === "committed" && measuredPin === currentPin ? "committed" : "provisional",
  };
}
