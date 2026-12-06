import type { ModelRoleAssignment } from "../rag-store-model-roles-seam";
import {
  ProviderConfigError,
  parseCandidateKey,
  type ModelConfig,
  type ProviderConfig,
} from "./provider-config";

/**
 * Turn the store's assignment rows into the role chains the provider seam resolves
 * (ADR-0070).
 *
 * A role's rows are its chain in `position` order, so the positions must be exactly
 * `0 … n−1`: a hole or a duplicate would make "the second candidate" ambiguous, and a
 * chain is only meaningful as an ordered list. The check is here rather than left to
 * the store because the value also has a non-store source in tests, and a malformed
 * assignment must fail as a config fault at the seam, never resolve to a shorter chain.
 *
 * An empty row set is the catalog default: the caller falls back to `models.json`'s
 * chains when this returns no roles. The function does not read the catalog, so it can
 * be tested without one.
 */
export function roleChainsFromAssignments(assignments: readonly ModelRoleAssignment[]): RoleChains {
  const byRole = new Map<string, ModelRoleAssignment[]>();
  for (const assignment of assignments) {
    const rows = byRole.get(assignment.role);
    if (rows === undefined) byRole.set(assignment.role, [assignment]);
    else rows.push(assignment);
  }
  const chains: Record<string, readonly string[]> = {};
  for (const [role, rows] of byRole) {
    rows.sort((a, b) => a.position - b.position);
    rows.forEach((row, index) => {
      if (row.position !== index) {
        throw new ProviderConfigError(
          `model role assignment: role "${role}" has a gap at position ${index} ` +
            `(found ${row.position}) — a chain is a contiguous ordered list`,
        );
      }
    });
    chains[role] = rows.map((row) => `${row.provider}:${row.modelId}`);
  }
  return chains;
}

/**
 * A deployment's serving assignment: role → ordered candidate keys. This is the
 * value the store holds and the admin edits; the catalog (`models.json`) supplies
 * the vendors, models and the default chains a fresh deployment is seeded with.
 */
export type RoleChains = Readonly<Record<string, readonly string[]>>;

/** The catalog's own role chains — the seed for an empty assignment table and the
 * "reset to defaults" value the admin surface writes. */
export function defaultRoleChains(config: ProviderConfig): RoleChains {
  const out: Record<string, readonly string[]> = {};
  for (const [role, entry] of Object.entries(config.roles)) {
    out[role] = [...entry.chain];
  }
  return out;
}

/** True when the model declares what the role buys. `chat` needs both generation and
 * streaming — a candidate that cannot stream would break the answer wire. */
function capabilitySatisfied(
  roleCapability: "chat" | "embed" | "decide",
  model: ModelConfig,
): boolean {
  switch (roleCapability) {
    case "chat":
      return model.capabilities.includes("generate") && model.capabilities.includes("stream");
    case "embed":
      return model.capabilities.includes("embed");
    case "decide":
      return model.capabilities.includes("decide");
  }
}

/**
 * Apply a serving assignment over the catalog, returning the effective config.
 *
 * Every assigned role must exist in the catalog, every chain must be non-empty, every
 * candidate must resolve to a declared model, and that model must declare the
 * capability the role buys. A fault is a `ProviderConfigError` at wiring time — an
 * assignment that names a model the catalog does not carry, or one that cannot do the
 * role's job, must never degrade into a silently different chain.
 *
 * The value is pure: the caller decides where the assignment came from (the store in
 * serving, the file in a script).
 */
export function applyRoleChains(config: ProviderConfig, chains: RoleChains): ProviderConfig {
  const roles = { ...config.roles };
  const assigned: Record<string, readonly string[]> = {};
  for (const [role, chain] of Object.entries(chains)) {
    const declared = config.roles[role];
    if (declared === undefined) {
      throw new ProviderConfigError(`provider config: assignment names unknown role "${role}"`);
    }
    if (chain.length === 0) {
      throw new ProviderConfigError(`provider config: role "${role}" has an empty chain`);
    }
    for (const key of chain) {
      const [vendor, modelId] = parseCandidateKey(key);
      const vendorConfig = config.vendors[vendor];
      const modelConfig = vendorConfig?.models[modelId];
      if (!vendorConfig || !modelConfig) {
        throw new ProviderConfigError(
          `provider config: role "${role}" references unknown candidate "${key}"`,
        );
      }
      const roleCapability = declared.capability ?? "chat";
      if (!capabilitySatisfied(roleCapability, modelConfig)) {
        throw new ProviderConfigError(
          `provider config: role "${role}" needs a ${roleCapability} model, "${key}" does not declare it`,
        );
      }
    }
    assigned[role] = [...chain];
  }
  for (const [role, chain] of Object.entries(assigned)) {
    roles[role] = { ...roles[role], chain: [...chain] };
  }
  return { ...config, roles };
}
