import { ProviderConfigError, type Logger, type ProviderConfig } from "@app/infra";
import { runStoreEffect } from "@app/kajianq-domain";
import {
  ChatConfigError,
  createProvidersFromEnv,
  createRagStoreFromEnv,
  loadEffectiveProviderConfig,
  type ChatProviders,
} from "./chat-wiring";

/**
 * The boot's provider posture (ADR-0070): the provider set the deployment actually
 * wires, and the one structured report naming the keys it lacks. Split from the
 * serving entry so the socket code and the posture code each stay inside the agentic
 * file cap; the composition root still calls both exactly once.
 */

/**
 * Emit the provider posture ONCE at startup: which env vars the chat path found
 * absent — including the optional decision role's — and which decision candidate
 * the personal-data posture dropped. **Names only, never values**: resolve
 * `providers` through the same `createProvidersFromEnv` the request path uses,
 * from the boot's one filtered chat env view (`chatEnvFrom`), so the report
 * cannot drift from what serving wires.
 */
export function reportProviderPosture(providers: ChatProviders, logger: Logger): void {
  logger.info("providers.posture", {
    reviewer: providers.reviewer === null ? "not_wired" : "wired",
    preGate: providers.decider === null ? "not_wired" : "active",
    // ADR-0042's bench gate state: "provisional" = the head serves pending the
    // committed bench report (the aggregator migration ships it so); the
    // committed report is what flips it. Visible at every boot, never silent.
    decisionGate: providers.benchAdoption,
    missingKeys: providers.missingKeys.join(", ") || "none",
    ineligibleKeys: providers.ineligibleKeys.join(", ") || "none",
  });
}

/**
 * The boot posture's provider set. It reads the same effective config the request
 * path uses (the store's assignment over the catalog), so the report names the models
 * and keys the deployment actually serves with. A store that cannot answer degrades
 * the REPORT to the catalog defaults and says so — it must not turn a boot into a
 * crash loop — while a malformed catalog or assignment (a `ProviderConfigError`) still
 * fails the boot before a socket binds.
 */
export async function postureProviders(
  chatEnv: Record<string, string>,
  env: Record<string, string | undefined>,
  logger: Logger,
  resolveConfig?: () => Promise<ProviderConfig>,
): Promise<ChatProviders> {
  try {
    let config;
    if (resolveConfig !== undefined) {
      config = await resolveConfig();
    } else {
      const store = createRagStoreFromEnv(env);
      config = await loadEffectiveProviderConfig(() =>
        runStoreEffect(store.listModelRoleAssignments()),
      );
    }
    return createProvidersFromEnv(chatEnv, config);
  } catch (err) {
    if (err instanceof ProviderConfigError) throw err;
    if (err instanceof ChatConfigError) return createProvidersFromEnv(chatEnv);
    logger.warn("providers.assignment_unreadable", {
      error: err instanceof Error ? err.message : String(err),
    });
    return createProvidersFromEnv(chatEnv);
  }
}
