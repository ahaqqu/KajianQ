import {
  applyRoleChains,
  createLogger,
  loadProviderConfig,
  modelConfigDrift,
  modelConfigDriftEmpty,
  modelConfigEntries,
  ProviderConfigError,
  roleChainsFromAssignments,
  type Logger,
  type ModelConfigDrift,
  type ProviderConfig,
  type RagStore,
} from "@app/infra";
import { runStoreEffect } from "@app/kajianq-domain";
import { ChatConfigError, createRagStoreFromEnv } from "./chat-wiring";

/**
 * The boot-time `model_configs` sync (ADR-0022 decision 3): make the mirror equal the
 * effective provider config before the process serves, and check it.
 *
 * "Effective" means the catalog with the deployment's stored role assignment applied
 * (ADR-0070), so the rows the admin detail reads name the models that can actually
 * answer — not the catalog defaults the deployment may have replaced.
 *
 * The result is reported, never thrown on a store fault: a database that is briefly
 * unreachable must not turn a provider-config boot into a crash loop, and the admin
 * detail independently refuses a mirror that disagrees with the config, so the stale
 * state is unreadable rather than silently served. The structured `model_config.*`
 * log lines are the ops signal, and they carry counts and an outcome — never a row's
 * payload.
 *
 * A missing `DATABASE_URL` is the configured "no store" posture, exactly as the
 * scheduled cleanup treats it: skipped and reported as such, not a failure.
 */
export type ModelConfigSyncResult = {
  ok: boolean;
  skipped: boolean;
  /** Derived rows written. */
  synced: number;
  /** Post-sync disagreement, if any; null when the mirror could not be read. */
  drift: ModelConfigDrift | null;
};

export type ModelConfigSyncDeps = {
  /** The effective config; defaults to the store's assignment over the checked-in
   * catalog. */
  config?: ProviderConfig;
  createStore?: (env: Record<string, string | undefined>) => RagStore;
  runStore?: typeof runStoreEffect;
  logger?: Logger;
};

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The catalog defaults, or the stored assignment applied over them. Exported so the
 * serving wiring and the admin mirror read the same value the boot sync writes. */
export async function effectiveProviderConfig(
  store: RagStore,
  runStore: typeof runStoreEffect = runStoreEffect,
): Promise<ProviderConfig> {
  const rows = await runStore(store.listModelRoleAssignments());
  if (rows.length === 0) return loadProviderConfig();
  return applyRoleChains(loadProviderConfig(), roleChainsFromAssignments(rows));
}

export async function syncModelConfigMirror(
  env: Record<string, string | undefined>,
  deps: ModelConfigSyncDeps = {},
): Promise<ModelConfigSyncResult> {
  const logger = deps.logger ?? createLogger({ service: "api", route: "bootstrap" });
  const runStore = deps.runStore ?? runStoreEffect;

  let store: RagStore;
  try {
    store = (deps.createStore ?? createRagStoreFromEnv)(env);
  } catch (err) {
    if (err instanceof ChatConfigError) {
      logger.warn("model_config.sync_skipped", { missing: err.missing ?? "unknown" });
      return { ok: true, skipped: true, synced: 0, drift: null };
    }
    throw err;
  }

  let config: ProviderConfig;
  if (deps.config !== undefined) {
    config = deps.config;
  } else {
    try {
      config = await effectiveProviderConfig(store, runStore);
    } catch (err) {
      // A malformed assignment is a config fault; a store that cannot answer is an
      // availability fault. Both are reported and neither crashes the boot, but the
      // reason names which one an operator has to fix.
      const reason = err instanceof ProviderConfigError ? "config" : "store";
      logger.error("model_config.sync_failed", { reason, error: messageOf(err) });
      return { ok: false, skipped: false, synced: 0, drift: null };
    }
  }

  let entries;
  try {
    entries = modelConfigEntries(config);
  } catch (err) {
    if (!(err instanceof ProviderConfigError)) throw err;
    logger.error("model_config.sync_failed", { reason: "derive", error: messageOf(err) });
    return { ok: false, skipped: false, synced: 0, drift: null };
  }

  try {
    await runStore(store.syncModelConfigs(entries));
    const rows = await runStore(store.listModelConfigs());
    const drift = modelConfigDrift(entries, rows);
    if (!modelConfigDriftEmpty(drift)) {
      logger.error("model_config.drift", {
        missing: drift.missing.length,
        unexpected: drift.unexpected.length,
        changed: drift.changed.length,
        inactive: drift.inactive.length,
      });
      return { ok: false, skipped: false, synced: entries.length, drift };
    }
    logger.info("model_config.synced", { rows: entries.length });
    return { ok: true, skipped: false, synced: entries.length, drift: null };
  } catch (err) {
    logger.error("model_config.sync_failed", { reason: "store", error: messageOf(err) });
    return { ok: false, skipped: false, synced: 0, drift: null };
  }
}
