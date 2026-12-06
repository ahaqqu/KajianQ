import * as v from "valibot";
import { ModelPriceSchema } from "./model-price";

const nonEmpty = () => v.pipe(v.string(), v.minLength(1));

/**
 * The model-config surface's wire shapes (ADR-0070): the effective serving
 * assignment, the catalog an operator may choose from, and the one write the surface
 * accepts.
 *
 * All three are admin-only and deliberately absent from the public OpenAPI document,
 * like every other admin shape. The catalog is derived from the checked-in provider
 * config, so a model, price or vendor term is never editable from the browser — the
 * operator chooses among reviewed entries; adding one stays a code review and a
 * privacy-register row.
 */

/** The most candidates one role may chain. A chain is a failover tail, not a routing
 * table; a longer list would be configured-looking capacity nobody measured. */
export const ADMIN_MODEL_CHAIN_MAX = 4;

/** One candidate in a role's chain: a vendor key and a model id, both catalog data. */
export const AdminModelCandidateSchema = v.object({
  provider: nonEmpty(),
  modelId: nonEmpty(),
});

export type AdminModelCandidate = v.InferOutput<typeof AdminModelCandidateSchema>;

/** One catalog model as the picker reads it: what it can do, its vector width when it
 * embeds, and the price the trace's cost arithmetic uses. */
export const AdminModelCatalogModelSchema = v.object({
  provider: nonEmpty(),
  modelId: nonEmpty(),
  capabilities: v.array(v.picklist(["generate", "stream", "embed", "decide"])),
  dimensions: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
  priceMicroUsdPerMTok: ModelPriceSchema,
});

export type AdminModelCatalogModel = v.InferOutput<typeof AdminModelCatalogModelSchema>;

/** One vendor row: its terms, the env variable its key binds to, and whether this
 * process actually has that key — the fact that turns a selectable option into one
 * that will answer. The key's value never crosses this boundary. */
export const AdminModelVendorSchema = v.object({
  provider: nonEmpty(),
  keyEnv: nonEmpty(),
  keyPresent: v.boolean(),
  freeTier: v.boolean(),
  personalDataAllowed: v.boolean(),
});

export type AdminModelVendor = v.InferOutput<typeof AdminModelVendorSchema>;

/** One role: what it buys, whether its calls carry personal data, the chain it serves
 * now, the catalog default it returns to on reset, and the env names its current chain
 * needs but this process lacks. */
export const AdminModelRoleSchema = v.object({
  role: nonEmpty(),
  capability: v.picklist(["chat", "embed", "decide"]),
  personalData: v.boolean(),
  chain: v.array(AdminModelCandidateSchema),
  defaultChain: v.array(AdminModelCandidateSchema),
  missingKeys: v.array(nonEmpty()),
});

export type AdminModelRole = v.InferOutput<typeof AdminModelRoleSchema>;

/** The read the admin page builds its pickers and status from. */
export const AdminModelConfigSchema = v.object({
  roles: v.array(AdminModelRoleSchema),
  catalog: v.object({
    vendors: v.array(AdminModelVendorSchema),
    models: v.array(AdminModelCatalogModelSchema),
  }),
});

export type AdminModelConfig = v.InferOutput<typeof AdminModelConfigSchema>;

/**
 * The one write: every role that has a chain, as ordered candidate lists. A role the
 * body omits keeps its current chain; a role with an empty list is a 400, not a way to
 * disable a role — the catalog default is what an operator returns to, and the surface
 * has no "off" state for a role the pipeline calls.
 */
export const AdminModelConfigUpdateSchema = v.object({
  roles: v.record(
    nonEmpty(),
    v.pipe(v.array(AdminModelCandidateSchema), v.minLength(1), v.maxLength(ADMIN_MODEL_CHAIN_MAX)),
  ),
});

export type AdminModelConfigUpdate = v.InferOutput<typeof AdminModelConfigUpdateSchema>;

/** The reset body: no fields. Present so the route still requires a JSON body, which
 * keeps every admin write one media type and one CSRF pair. */
export const AdminModelConfigResetSchema = v.object({});

/**
 * One candidate to probe before it is trusted: the role whose capability the candidate
 * must satisfy, plus the exact provider and model the picker holds. The server checks
 * all three against the reviewed catalog — the body can name an entry, never add one.
 */
export const AdminModelTestRequestSchema = v.object({
  role: nonEmpty(),
  provider: nonEmpty(),
  modelId: nonEmpty(),
});

export type AdminModelTestRequest = v.InferOutput<typeof AdminModelTestRequestSchema>;

/**
 * What the probe found. A provider-side failure is a result, not an HTTP error: the
 * operator asked "does this answer?" and "no, with this reason" is the answer. The
 * `error` is the vendor's typed failure or the missing-key name, never a credential.
 */
export const AdminModelTestResultSchema = v.object({
  ok: v.boolean(),
  provider: nonEmpty(),
  modelId: nonEmpty(),
  latencyMs: v.pipe(v.number(), v.minValue(0)),
  /** The small thing the model returned: the reply text, the vector width, or that the
   * decision seam answered. */
  detail: v.optional(v.string()),
  error: v.optional(v.string()),
  /** What the probe's one bounded call cost, in micro-USD — shown so the operator can
   * see that a test is not free, however small. */
  costMicroUsd: v.optional(v.pipe(v.number(), v.minValue(0))),
});

export type AdminModelTestResult = v.InferOutput<typeof AdminModelTestResultSchema>;
