import * as v from "valibot";
import modelsJson from "./models.json";

/**
 * Provider config contract (ADR-0022, ADR-0070). This schema is deliberately
 * vendor-name-free: vendor identity is data in `models.json`, never a literal
 * in TypeScript — the boundary gate proves it by scanning .ts and not .json.
 * The model ids, endpoints, env names and profile names all arrive as config
 * values.
 */

/**
 * A config fault discovered at wiring time: a schema mismatch, a malformed
 * chain, a dangling candidate, a non-empty `default` profile, or an unknown
 * profile. Every fault is this one class so the composition root can tell
 * "this deployment is misconfigured" from a code defect; a schema fault keeps
 * valibot's error as `cause`.
 */
export class ProviderConfigError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProviderConfigError";
  }
}

const PriceSchema = v.object({
  in: v.pipe(v.number(), v.integer(), v.minValue(0)),
  out: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

const CapabilitiesSchema = v.array(v.picklist(["generate", "stream", "embed", "decide"]));

const ModelSchema = v.object({
  capabilities: CapabilitiesSchema,
  /** Output dimensions for embedding models (MRL truncation target). */
  dimensions: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
  priceMicroUsdPerMTok: PriceSchema,
});

const VendorSchema = v.object({
  baseUrl: v.pipe(v.string(), v.url()),
  apiKeyEnv: v.pipe(v.string(), v.minLength(1)),
  /** The wire the vendor speaks. `chat-completions` covers generation and embeddings;
   * `decisions` and `systemone` are the typed decision wires, dispatched to their own
   * adapters. A new wire is added here and in the decider dispatch together. */
  protocol: v.picklist(["chat-completions", "decisions", "systemone"]),
  /** Free-tier traffic may be used for vendor training — personal data never routes here. */
  freeTier: v.boolean(),
  personalDataAllowed: v.boolean(),
  models: v.record(v.string(), ModelSchema),
});

/**
 * A named role-chain override set: the profile name selects it, and each entry
 * replaces one declared role's chain. A profile may not invent a role, and its
 * candidates are validated exactly like the base chains. The reserved `default`
 * entry must be empty: that name is the base `roles` block, which the loader
 * returns untouched.
 */
const ProfilesSchema = v.record(v.string(), v.record(v.string(), v.array(v.string())));

export const ProviderConfigSchema = v.object({
  vendors: v.record(v.string(), VendorSchema),
  /** Role → ordered fallback chain of "vendor:model" candidate keys. */
  roles: v.record(
    v.string(),
    v.object({
      chain: v.array(v.string()),
      /** What the role buys from a model — the capability an assigned candidate must
       * declare. `chat` is the default because most roles generate text; `embed` and
       * `decide` mark the two roles whose candidate must support that wire. */
      capability: v.optional(v.picklist(["chat", "embed", "decide"])),
      /** Whether the role serves a real call in the product or exists only so a
       * benchmark can resolve its candidates. The admin surface lists serving roles
       * only: a bench role is resolved directly by its script, never switched live. */
      kind: v.optional(v.picklist(["serving", "bench"])),
      /** The ADR-0042 bench gate's adoption state, carried by a serving role that
       * rides a bench gate (only `decision`): "provisional" = the head ships pending
       * the committed bench report; "committed" = a committed report passed for this
       * head. The boot posture report names the state — visibility for the operator,
       * never a wiring switch (ADR-0042 has no enable flag). Absent reads as
       * "provisional" wherever a gate is judged. */
      benchAdoption: v.optional(v.picklist(["provisional", "committed"])),
      /** The prompt-wording pin the committed report measured — the
       * `promptsSha256` its run file carries. A `committed` marker reports as
       * provisional until the role's current wording hashes to this value, so an
       * adoption cannot outlive the wording it was measured on. Only the
       * `decision` role carries one. */
      benchPromptsSha256: v.optional(v.pipe(v.string(), v.regex(/^sha256:[0-9a-f]{64}$/))),
    }),
  ),
  /** Named override sets selected by `PROVIDER_PROFILE` for benchmarks and CLIs; serving
   * reads a store assignment instead (ADR-0070). The default profile is `roles`. */
  profiles: v.optional(ProfilesSchema),
});

export type ProviderConfig = v.InferOutput<typeof ProviderConfigSchema>;
export type VendorConfig = v.InferOutput<typeof VendorSchema>;
export type ModelConfig = v.InferOutput<typeof ModelSchema>;

/** A parsed chain candidate: which vendor, which model entry. */
export type Candidate = {
  vendor: string;
  vendorConfig: VendorConfig;
  modelId: string;
  modelConfig: ModelConfig;
};

/** Split a "vendor:model" chain key. */
export function parseCandidateKey(key: string): [vendor: string, modelId: string] {
  const sep = key.indexOf(":");
  if (sep <= 0 || sep === key.length - 1) {
    throw new ProviderConfigError(
      `provider config: malformed candidate key "${key}" (expected "vendor:model")`,
    );
  }
  return [key.slice(0, sep), key.slice(sep + 1)];
}

/** Cross-field validation the schema cannot express: every chain candidate must
 * reference an existing vendor model, and no chain may be empty. */
function assertChainResolvable(
  config: ProviderConfig,
  label: string,
  chain: readonly string[],
): void {
  if (chain.length === 0) {
    throw new ProviderConfigError(`provider config: ${label} has an empty chain`);
  }
  for (const candidate of chain) {
    const [vendor, modelId] = parseCandidateKey(candidate);
    const vendorConfig = config.vendors[vendor];
    if (!vendorConfig) {
      throw new ProviderConfigError(
        `provider config: ${label} references unknown vendor "${vendor}"`,
      );
    }
    if (!vendorConfig.models[modelId]) {
      throw new ProviderConfigError(
        `provider config: ${label} references unknown model "${modelId}" on vendor "${vendor}"`,
      );
    }
  }
}

/** The implicit profile: the `roles` block exactly, with no overrides. */
export const DEFAULT_PROFILE = "default";

/**
 * Validate a raw provider config object. Throws on the first config fault: a
 * schema mismatch, an unknown protocol, a bad URL, a dangling chain candidate,
 * an override of a role that does not exist, or a non-empty `default` profile
 * — a wrong config must fail at wiring time, never degrade to a silent default.
 *
 * Every fault leaves here as a `ProviderConfigError`; valibot's error rides
 * along as the `cause` of a schema failure so its issues stay readable.
 */
export function parseProviderConfig(raw: unknown): ProviderConfig {
  let config: ProviderConfig;
  try {
    config = v.parse(ProviderConfigSchema, raw);
  } catch (err) {
    if (err instanceof v.ValiError) {
      throw new ProviderConfigError(`provider config: ${err.message}`, { cause: err });
    }
    throw err;
  }

  // `default` is the base `roles` block, which `applyProfile` returns before
  // consulting `profiles`: a non-empty entry here would validate and then be
  // ignored, so it is a fault rather than a second way to say "no overrides".
  const defaultOverrides = config.profiles?.[DEFAULT_PROFILE];
  if (defaultOverrides !== undefined && Object.keys(defaultOverrides).length > 0) {
    throw new ProviderConfigError(
      `provider config: profile "${DEFAULT_PROFILE}" must be empty — the default profile is the base roles block; declare overrides under a named profile`,
    );
  }

  for (const [role, { chain }] of Object.entries(config.roles)) {
    assertChainResolvable(config, `role "${role}"`, chain);
  }
  for (const [profile, overrides] of Object.entries(config.profiles ?? {})) {
    for (const [role, chain] of Object.entries(overrides)) {
      if (!(role in config.roles)) {
        throw new ProviderConfigError(
          `provider config: profile "${profile}" overrides unknown role "${role}"`,
        );
      }
      assertChainResolvable(config, `profile "${profile}" role "${role}"`, chain);
    }
  }
  return config;
}

let checkedIn: ProviderConfig | undefined;
const profileCache = new Map<string, ProviderConfig>();

/** The checked-in config, validated once per process (ADR-0022). */
function checkedInConfig(): ProviderConfig {
  checkedIn ??= parseProviderConfig(modelsJson);
  return checkedIn;
}

/**
 * Apply a profile's overrides to the base config. The default profile is the
 * base config itself, so `default` and an absent selection are the same chain
 * set; no override set can exist there because `parseProviderConfig` rejects a
 * non-empty one. A name the config does not declare throws a
 * `ProviderConfigError` listing the known profiles.
 */
function applyProfile(config: ProviderConfig, profile: string): ProviderConfig {
  if (profile === DEFAULT_PROFILE) return config;
  const overrides = config.profiles?.[profile];
  if (!overrides) {
    const known = [...new Set([DEFAULT_PROFILE, ...Object.keys(config.profiles ?? {})])];
    throw new ProviderConfigError(
      `provider config: unknown PROVIDER_PROFILE "${profile}" (known: ${known.join(", ")})`,
    );
  }
  const roles = { ...config.roles };
  for (const [role, chain] of Object.entries(overrides)) {
    // The entry's other facts (capability, bench adoption) belong to the role, not to
    // the chain a profile swaps, so only `chain` is replaced.
    roles[role] = { ...roles[role], chain: [...chain] };
  }
  return { ...config, roles };
}

/**
 * The checked-in provider config with the selected profile's overrides applied. A
 * profile is a benchmark/CLI selection (ADR-0070), not the serving switch: serving
 * composes the store's per-role assignment over the default chains instead. `profile`
 * absent or empty selects those default chains; an unknown name is a
 * `ProviderConfigError` naming it — never a silent fall back to the default.
 *
 * The config is immutable for the process's lifetime, so the parse is cached
 * per profile; an unknown profile throws on every call and is never cached.
 */
export function loadProviderConfig(profile: string = DEFAULT_PROFILE): ProviderConfig {
  const selected = profile.trim() === "" ? DEFAULT_PROFILE : profile.trim();
  const cached = profileCache.get(selected);
  if (cached) return cached;
  const config = applyProfile(checkedInConfig(), selected);
  profileCache.set(selected, config);
  return config;
}

/**
 * Resolve a role's chain into parsed candidates, in order. Re-validates
 * candidate existence: unlike `parseProviderConfig`, this also serves
 * ad-hoc configs built in code (test fixtures, future programmatic
 * overrides) that never passed through load-time validation.
 */
export function resolveChain(config: ProviderConfig, role: string): Candidate[] {
  const roleEntry = config.roles[role];
  if (!roleEntry) {
    throw new ProviderConfigError(`provider config: unknown role "${role}"`);
  }
  return roleEntry.chain.map((key) => {
    const [vendor, modelId] = parseCandidateKey(key);
    const vendorConfig = config.vendors[vendor];
    const modelConfig = vendorConfig?.models[modelId];
    if (!vendorConfig || !modelConfig) {
      throw new ProviderConfigError(`provider config: unknown candidate "${key}"`);
    }
    return {
      vendor,
      vendorConfig,
      modelId,
      modelConfig,
    };
  });
}
