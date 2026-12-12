import * as v from "valibot";
import { CHAIN_EVIDENCE_TRACE_LIMIT, CostRecordSchema } from "./trace-primitives";

/**
 * The reads the retriever made to resolve citation evidence: the chunks a citation
 * label named in the question (`citation_lookup`), and the transmission rows
 * retrieval read for the children it put in context (`chain_evidence`).
 *
 * `evidenceEventSchemas` is the tuple `./trace-retriever` composes into its stage's
 * event set: `kind` stays the only discriminator, and no reader branches on a
 * module.
 */
export const citationLookupEventSchema = v.object({
  /** A deterministic citation-label lookup: the retriever read the chunks a
   * citation label named in the verbatim question addresses, one bounded read
   * per label. It also records the spans it saw and did not resolve, so a
   * declined form leaves a trace instead of reading as a question that named
   * no label. Labels are caller-supplied strings; the engine interprets
   * neither them nor the metadata keys the read matched. */
  stage: v.literal("retriever"),
  kind: v.literal("citation_lookup"),
  detail: v.object({
    /** The labels the question named, normalized, in first-appearance order. */
    labels: v.array(v.pipe(v.string(), v.minLength(1))),
    /** Labels no stored row carried. A label here added no chunk, so the
     * generator never sees it as evidence — the canonical refusal is the
     * answer, and the trace says the lookup ran rather than stayed silent. */
    missing: v.array(v.pipe(v.string(), v.minLength(1))),
    /** Citation-shaped spans the question wrote and the lookup did not
     * resolve, each with the caller's reason. Optional so a trace recorded
     * before the field existed still parses; a span here is the trace's
     * statement that "no label" and "declined this label" are different
     * states, never silent. */
    dropped: v.optional(
      v.array(
        v.object({
          label: v.pipe(v.string(), v.minLength(1)),
          /** Caller vocabulary, opaque to the engine (e.g. range, collection). */
          reason: v.pipe(v.string(), v.minLength(1)),
        }),
      ),
    ),
    /** Chunks added; the configured budget; whether the read or the budget left
     * a matching row out. */
    returned: v.pipe(v.number(), v.integer(), v.minValue(0)),
    cap: v.pipe(v.number(), v.integer(), v.minValue(0)),
    truncated: v.boolean(),
  }),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

/**
 * The `chain_evidence` trace event variant: the transmission rows retrieval read
 * for the children it put in context, recorded beside the `retrieval` event.
 *
 * **Why it exists.** A chunk's own metadata carries at most one flattened
 * classification, while the source classifies each transmission separately, so
 * the same passage can be sound through one chain and weak through another. A
 * citation that presented only the flattened value would be a claim the store
 * never made, and a trace that showed none of the rows could not tell "this
 * evidence has no chain" from "nobody looked". This event is that record: which children were
 * consulted, how many rows each holds, and every row's ordered narrator sequence
 * with its classification and attribution.
 *
 * **Neutrality is structural.** `chains` is stored order (the seam's insertion
 * sequence), never a classification ranking, and it is the FULL list the read
 * returned for the child — a reader must be able to present every row, so a
 * producer may not sort it, dedupe it, or drop the weaker ones. The event is
 * written even when no row exists (`consulted` counts the children read,
 * `children` stays empty): "the evidence carries no transmission row" is a
 * result, and it must not read the same as a run that never read.
 *
 * A grade never travels alone: `grade` and `grader` are present or absent
 * together, mirroring the schema's attribution constraint, so a reader can never
 * render an unattributed classification.
 */

/** One transmission row: the ordered sequence, its classification and the grader. */
export const chainEvidenceRowSchema = v.pipe(
  v.object({
    /** The ordered narrator sequence, exactly as stored — order is the chain. */
    narratorIds: v.pipe(v.array(v.pipe(v.string(), v.minLength(1))), v.minLength(1)),
    /** The row's classification, or absent when no verdict exists. */
    grade: v.optional(v.pipe(v.string(), v.minLength(1))),
    /** The grader whose verdict `grade` is. Present exactly when `grade` is. */
    grader: v.optional(v.pipe(v.string(), v.minLength(1))),
    /** The source's own address for the row, when it has one. */
    sourceRef: v.optional(v.pipe(v.string(), v.minLength(1))),
  }),
  v.check(
    (row) => (row.grade === undefined) === (row.grader === undefined),
    "a chain row carries its grade and grader together",
  ),
);

export type ChainEvidenceRow = v.InferOutput<typeof chainEvidenceRowSchema>;

/** One consulted child and the rows the read returned for it. */
export const chainEvidenceChildSchema = v.object({
  childId: v.pipe(v.string(), v.minLength(1)),
  /** In stored order, never re-ranked by classification. */
  chains: v.pipe(v.array(chainEvidenceRowSchema), v.maxLength(CHAIN_EVIDENCE_TRACE_LIMIT)),
  /**
   * True when the child holds more rows than the bound carried. The list is then
   * a prefix, and a consumer that renders only it must say so rather than present
   * a partial transmission as the whole.
   */
  moreMayExist: v.optional(v.boolean()),
});

export type ChainEvidenceChild = v.InferOutput<typeof chainEvidenceChildSchema>;

export const chainEvidenceDetailSchema = v.object({
  /** How many retrieved children the read covered, whether or not each had a row. */
  consulted: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /** The per-child bound the run applied. */
  perChildCap: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /** The children that hold at least one row, in retrieval order. */
  children: v.array(chainEvidenceChildSchema),
  /** Chain-bearing children the read did NOT cover, in retrieval order: mark them
   * unread instead of rendering a flattened grade. Absent means all were read. */
  notConsulted: v.optional(v.array(v.pipe(v.string(), v.minLength(1)))),
  /**
   * Narrator ids a chain named that the catalogue does not hold, in first-seen
   * order. Reported rather than dropped: an unknown narrator is a resolution gap,
   * and a citation that rendered the chain without it would hide one.
   */
  missingNarratorIds: v.array(v.pipe(v.string(), v.minLength(1))),
});

export type ChainEvidenceDetail = v.InferOutput<typeof chainEvidenceDetailSchema>;

export const chainEvidenceEventSchema = v.object({
  stage: v.literal("retriever"),
  kind: v.literal("chain_evidence"),
  detail: chainEvidenceDetailSchema,
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

export const evidenceEventSchemas = [citationLookupEventSchema, chainEvidenceEventSchema] as const;
