import {
  applyRoleChains,
  loadProviderConfig,
  modelConfigDrift,
  modelConfigDriftEmpty,
  modelConfigEntries,
  ProviderConfigError,
  type ModelConfigDrift,
  type ModelConfigRecord,
  type ModelRoleAssignmentInput,
  type ProviderConfig,
  type RoleChains,
} from "@app/infra";
import {
  AdminModelConfigUpdateSchema,
  type AdminModelConfig,
  type AdminModelConfigUpdate,
} from "@app/contracts";
import * as v from "valibot";
import { loadEffectiveProviderConfig, type StoreWiring } from "./chat-wiring";
import { effectiveProviderConfig } from "./model-config-boot";

/**
 * The admin detail's gate on the `model_configs` mirror (ADR-0022 decision 3).
 *
 * The effective config is the source of truth and the mirror is derived from it; the
 * admin may only decorate a trace with mirror data while the two agree. "Effective"
 * means the catalog with the deployment's stored role assignment applied (ADR-0070),
 * so a role the operator moved to another model must not leave the detail reading a
 * mirror built from the old chain. This reads the effective config, derives the rows,
 * reads the mirror, and reports the drift — a caller that receives `current` has the
 * rows the config says the mirror must equal, and one that receives `drift` must
 * refuse the read rather than show a retired model or price as current.
 *
 * A config fault is its own outcome: a dangling assignment or a malformed catalog is
 * a wiring-time configuration failure, not a mirror finding, and the route answers it
 * with the unavailable status so the operator is not shown a half-explained page.
 */
export type MirrorRead =
  | { kind: "current"; rows: readonly ModelConfigRecord[] }
  | { kind: "drift"; drift: ModelConfigDrift }
  | { kind: "config"; error: string };

export async function readModelConfigMirror(input: {
  /** Resolve the effective config at read time — the assignment lives in the store. */
  loadConfig: () => Promise<ProviderConfig>;
  list: () => Promise<readonly ModelConfigRecord[]>;
}): Promise<MirrorRead> {
  let entries;
  try {
    entries = modelConfigEntries(await input.loadConfig());
  } catch (err) {
    if (err instanceof ProviderConfigError) return { kind: "config", error: err.message };
    throw err;
  }
  const rows = await input.list();
  const drift = modelConfigDrift(entries, rows);
  return modelConfigDriftEmpty(drift) ? { kind: "current", rows } : { kind: "drift", drift };
}

/**
 * The roles whose serving calls carry personal data (ADR-0043): the generator and
 * reviewer see the question and the draft; the router reads the question and a bounded
 * prior-turn window; the retriever embeds sub-queries; the decision seam reads claim
 * spans and the rerank question. The summarizer carries corpus text only.
 *
 * The admin surface uses this to refuse a free-tier or personal-data-forbidding
 * candidate for these roles at save time. The runtime filter at each seam stays the
 * hard stop — this is the operator-facing refusal that keeps a save from creating a
 * chain that would fail every call.
 */
export const PERSONAL_DATA_ROLES: ReadonlySet<string> = new Set([
  "cheap",
  "generator",
  "reviewer",
  "reviewer-live",
  "embedder",
  "decision",
]);

/** A write the surface refuses: an unknown or bench role, a duplicate candidate, or a
 * candidate the role cannot use. The message is operator-readable and names roles and
 * catalog keys, never content. */
export class ModelConfigUpdateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelConfigUpdateError";
  }
}

/** Whether the env carries a non-empty string under the key's name. The serving
 * bindings hold non-string handles too (`ASSETS`), so presence is judged by the value's
 * shape — never by truthiness, which would report an empty string as configured. */
function keyPresent(env: Readonly<Record<string, unknown>>, key: string): boolean {
  const value = env[key];
  return typeof value === "string" && value !== "";
}

/** One chain key as the wire's candidate pair. A model id may itself contain a colon
 * (`vendor:model:tag`), so the split is only ever at the FIRST colon. */
function candidateOf(key: string): { provider: string; modelId: string } {
  const sep = key.indexOf(":");
  return { provider: key.slice(0, sep), modelId: key.slice(sep + 1) };
}

/**
 * The read the admin page renders: every serving role with its effective chain, its
 * catalog default, and the env keys its chain needs but this process lacks; plus the
 * catalog the pickers choose from. Only catalog data and role names cross this
 * boundary — never a key's value, never chat content.
 */
export function buildAdminModelConfig(input: {
  /** The catalog with the deployment's assignment applied. */
  config: ProviderConfig;
  /** The checked-in catalog, whose chains are each role's default. */
  catalog: ProviderConfig;
  env: Readonly<Record<string, unknown>>;
}): AdminModelConfig {
  const roles: AdminModelConfig["roles"] = [];
  for (const [role, declared] of Object.entries(input.catalog.roles)) {
    if ((declared.kind ?? "serving") !== "serving") continue;
    const effective = input.config.roles[role];
    if (effective === undefined) continue;
    const chain = effective.chain.map(candidateOf);
    const missingKeys: string[] = [];
    for (const candidate of chain) {
      const keyEnv = input.catalog.vendors[candidate.provider]?.apiKeyEnv;
      if (keyEnv !== undefined && !keyPresent(input.env, keyEnv) && !missingKeys.includes(keyEnv)) {
        missingKeys.push(keyEnv);
      }
    }
    roles.push({
      role,
      capability: declared.capability ?? "chat",
      personalData: PERSONAL_DATA_ROLES.has(role),
      chain,
      defaultChain: declared.chain.map(candidateOf),
      missingKeys,
    });
  }
  roles.sort((a, b) => a.role.localeCompare(b.role));

  const vendors: AdminModelConfig["catalog"]["vendors"] = Object.entries(input.catalog.vendors)
    .map(([provider, vendor]) => ({
      provider,
      keyEnv: vendor.apiKeyEnv,
      keyPresent: keyPresent(input.env, vendor.apiKeyEnv),
      freeTier: vendor.freeTier,
      personalDataAllowed: vendor.personalDataAllowed,
    }))
    .sort((a, b) => a.provider.localeCompare(b.provider));

  const models: AdminModelConfig["catalog"]["models"] = Object.entries(input.catalog.vendors)
    .flatMap(([provider, vendor]) =>
      Object.entries(vendor.models).map(([modelId, model]) => ({
        provider,
        modelId,
        capabilities: [...model.capabilities],
        ...(model.dimensions !== undefined ? { dimensions: model.dimensions } : {}),
        priceMicroUsdPerMTok: {
          in: model.priceMicroUsdPerMTok.in,
          out: model.priceMicroUsdPerMTok.out,
        },
      })),
    )
    .sort((a, b) => a.provider.localeCompare(b.provider) || a.modelId.localeCompare(b.modelId));

  return { roles, catalog: { vendors, models } };
}

/**
 * Validate a write against the catalog and return the chains to persist.
 *
 * The rules, each a refusal rather than a silent adjustment:
 *  - a role must exist in the catalog and be a serving role (a bench role is resolved
 *    by its script, never switched live);
 *  - a chain may not name the same candidate twice — a retry of the model that just
 *    failed is not a failover;
 *  - every candidate must resolve and declare the role's capability (checked by
 *    `applyRoleChains`, the same gate the wiring uses, so a save cannot write a chain
 *    the serving path would then refuse);
 *  - a personal-data role may only use a vendor that allows personal data.
 *
 * A malformed catalog or a capability mismatch comes out of `applyRoleChains` as a
 * `ProviderConfigError`; the route maps both it and `ModelConfigUpdateError` to a 400.
 */
export function validateModelConfigUpdate(
  update: AdminModelConfigUpdate,
  catalog: ProviderConfig,
): RoleChains {
  const chains: Record<string, readonly string[]> = {};
  for (const [role, candidates] of Object.entries(update.roles)) {
    const declared = catalog.roles[role];
    if (declared === undefined) throw new ModelConfigUpdateError(`unknown role "${role}"`);
    if ((declared.kind ?? "serving") !== "serving") {
      throw new ModelConfigUpdateError(`role "${role}" is bench-only and cannot be switched live`);
    }
    const keys = candidates.map((candidate) => `${candidate.provider}:${candidate.modelId}`);
    if (new Set(keys).size !== keys.length) {
      throw new ModelConfigUpdateError(`role "${role}" lists the same candidate twice`);
    }
    chains[role] = keys;
  }
  if (Object.keys(chains).length === 0) {
    throw new ModelConfigUpdateError("no roles in the update");
  }
  // The write replaces the whole assignment, so a partial body would silently reset
  // every role it omits to the catalog default. Require the complete serving set: the
  // admin page always sends it, and an API caller gets a refusal rather than a reset.
  const servingRoles = Object.entries(catalog.roles)
    .filter(([, declared]) => (declared.kind ?? "serving") === "serving")
    .map(([role]) => role);
  const omitted = servingRoles.filter((role) => !(role in chains));
  if (omitted.length > 0) {
    throw new ModelConfigUpdateError(
      `the update omits serving role(s): ${omitted.sort().join(", ")}`,
    );
  }
  // Existence and capability, through the one gate the serving path also uses.
  applyRoleChains(catalog, chains);
  for (const [role, candidates] of Object.entries(update.roles)) {
    if (!PERSONAL_DATA_ROLES.has(role)) continue;
    for (const candidate of candidates) {
      const vendor = catalog.vendors[candidate.provider];
      if (vendor === undefined) continue; // applyRoleChains already refused it
      if (vendor.freeTier || vendor.personalDataAllowed !== true) {
        throw new ModelConfigUpdateError(
          `role "${role}" carries personal data; "${candidate.provider}:${candidate.modelId}" is not permitted for it`,
        );
      }
    }
  }
  return chains;
}

/** Flatten chains into the store's `(role, position)` rows. */
export function assignmentRowsOf(chains: RoleChains): ModelRoleAssignmentInput[] {
  return Object.entries(chains).flatMap(([role, keys]) =>
    keys.map((key, position) => {
      const candidate = candidateOf(key);
      return { role, position, provider: candidate.provider, modelId: candidate.modelId };
    }),
  );
}

/** The write's parse-and-validate step, kept here so the route names one outcome. A
 * body that does not decode and a chain that fails the catalog check are the same
 * refusal with, where available, the validator's own message. */
export type ModelConfigUpdatePlan =
  | { ok: true; chains: RoleChains }
  | { ok: false; message?: string };

export function parseModelConfigUpdate(body: unknown): ModelConfigUpdatePlan {
  const parsed = v.safeParse(AdminModelConfigUpdateSchema, body);
  if (!parsed.success) return { ok: false };
  try {
    return { ok: true, chains: validateModelConfigUpdate(parsed.output, loadProviderConfig()) };
  } catch (err) {
    if (err instanceof ModelConfigUpdateError || err instanceof ProviderConfigError) {
      return { ok: false, message: err.message };
    }
    throw err;
  }
}

/** The read's payload: the effective config through the same loader the chat path
 * uses, rendered with the catalog and the deployment's key presence. Throws when the
 * store cannot answer or the assignment is malformed — the route maps both to the
 * same unavailable answer. */
export async function readAdminModelConfig(
  store: StoreWiring,
  env: Readonly<Record<string, unknown>>,
): Promise<AdminModelConfig> {
  const config = await loadEffectiveProviderConfig(() =>
    store.runStore(store.fullStore.listModelRoleAssignments()),
  );
  return buildAdminModelConfig({ config, catalog: loadProviderConfig(), env });
}

/** The mirror read the trace detail gates on: the effective config derived through
 * the boot's resolver, then compared with the stored mirror rows. One call so the
 * route does not assemble the two halves itself. */
export function readMirrorForTrace(store: StoreWiring) {
  return readModelConfigMirror({
    loadConfig: () => effectiveProviderConfig(store.fullStore, store.runStore),
    list: () => store.runStore(store.fullStore.listModelConfigs()),
  });
}
