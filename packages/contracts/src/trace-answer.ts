import * as v from "valibot";
import { DecisionDetailSchema } from "./trace-decision";
import { CostRecordSchema, StageSchema } from "./trace-primitives";
import { productRulesEventSchema } from "./trace-product-rules";

/**
 * The answer path's trace variants: the context the assembler laid out
 * (`assembly`), every provider call (`llm_call`), the reviewer gate (`review`,
 * the citation-resolution record and the `decision` screen's verdict), the
 * deterministic product rules (`product_rules`, whose contract
 * `./trace-product-rules` owns), and the refusal a run delivered (`refusal`).
 *
 * `answerEventSchemas` is the tuple `./trace-events` composes into the closed
 * union: `kind` stays the only discriminator, and no reader branches on a module.
 */
const assemblyEventSchema = v.object({
  stage: v.literal("assembler"),
  kind: v.literal("assembly"),
  detail: v.object({
    turnCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
    chunkCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
  }),
  cost: v.optional(CostRecordSchema),
  /** The stage's wall-clock duration, measured by the runner; a stage with no
   * boundary event carries it in `cost.latencyMs`. */
  durationMs: v.optional(v.pipe(v.number(), v.minValue(0))),
  at: v.pipe(v.number(), v.integer()),
});

const llmCallEventSchema = v.object({
  stage: StageSchema,
  kind: v.literal("llm_call"),
  detail: v.optional(
    v.object({
      /** Caller-supplied label (e.g. "intent", "translate", "generate"). */
      purpose: v.optional(v.string()),
      /** The citation labels a directed second reading was pointed at. Present
       * only on that reading, so a refusal can be segmented by whether its
       * second reading named the addressed evidence or repeated the plain one. */
      addressed: v.optional(v.array(v.string())),
    }),
  ),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

const reviewEventSchema = v.object({
  stage: v.literal("reviewer"),
  kind: v.literal("review"),
  detail: v.object({
    /** The reviewer's reply. When `truncated` is true this is the provider's
     * cut prefix, not a complete verdict: the stage refuses the draft. */
    verdict: v.pipe(v.string(), v.minLength(1)),
    /** The retrieved citation labels the answer actually cited — the
     * deterministic gate's *pass* case. A set: order is not a contract. */
    grounded: v.optional(v.array(v.string())),
    /** True when the reviewer's reply carried no readable verdict:
     * distinguishes "passed" from "output unusable". */
    verdictParseFailed: v.optional(v.boolean()),
    /** True when the provider cut the reply at its output cap: the `verdict`
     * field is a prefix, never recorded as the reviewer's complete reply. */
    truncated: v.optional(v.boolean()),
  }),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

const citationResolutionEventSchema = v.object({
  /**
   * The deterministic gate compared a citation label the draft wrote with a
   * surah-name address under its numeric corpus label. The record is the trace's
   * statement that a named spelling grounded (or refused) as an address the draft
   * did not spell numerically, so the substitution is never silent machinery.
   */
  stage: v.literal("reviewer"),
  kind: v.literal("citation_resolution"),
  detail: v.object({
    /** One record per drafted label whose named surah resolved to numeric labels,
     * in draft order; a range records every address it names. */
    resolutions: v.pipe(
      v.array(
        v.object({
          /** The drafted label as the citation scan normalized it. */
          written: v.pipe(v.string(), v.minLength(1)),
          /** The numeric corpus labels the gate compared it as, in declared order. */
          labels: v.pipe(v.array(v.pipe(v.string(), v.minLength(1))), v.minLength(1)),
        }),
      ),
      v.minLength(1),
    ),
  }),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

const decisionEventSchema = v.object({
  /**
   * A decision-model call's verdict: the shape every stage that asks a
   * `Decider` to screen its fast path records. The call's spend rides on a
   * sibling `llm_call` event; the detail's fields are `DecisionDetailSchema`'s.
   */
  stage: StageSchema,
  kind: v.literal("decision"),
  detail: DecisionDetailSchema,
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

const refusalEventSchema = v.object({
  /**
   * The answer slot the DELIVERED text occupies, not the stage that wrote the
   * record: a `refusal` event is a delivery fact — the run settled on delivering
   * a refusal — so a run that answers before ever entering its generator records
   * `generator`, the slot that text replaces. A record naming a stage the run did
   * not enter is that slot standing in, not a wiring defect. The event does not
   * say the draft was replaced: a run whose own model wrote the refusal delivers
   * that draft — the pure refusal unchanged, a hybrid the paid reviewer passed
   * with the product rules' copy appended — and every mode that replaces the text
   * (including a hybrid the reviewer failed, could not read, or was not called
   * for) delivers product copy in its place. `detail.trigger` names the mode; a
   * `refusal` with no sibling `llm_call` and no `cost` is an answer no model was
   * asked for.
   */
  stage: StageSchema,
  kind: v.literal("refusal"),
  detail: v.optional(
    v.object({
      trigger: v.optional(v.string()),
    }),
  ),
  reason: v.pipe(v.string(), v.minLength(1)),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

export const answerEventSchemas = [
  assemblyEventSchema,
  llmCallEventSchema,
  reviewEventSchema,
  citationResolutionEventSchema,
  decisionEventSchema,
  productRulesEventSchema,
  refusalEventSchema,
] as const;
