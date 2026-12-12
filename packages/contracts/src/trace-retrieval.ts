import * as v from "valibot";
import { ChunkRefSchema, CostRecordSchema } from "./trace-primitives";

/**
 * The retrieved set and how it changed before assembly: the fused chunks
 * (`retrieval`), a filter the search gave up and the retry record
 * (`filter_relaxed`), the deterministic scope and neighbourhood expansions that
 * added children, and the decision-model reorder (`rerank`).
 *
 * `retrievalEventSchemas` is the tuple `./trace-retriever` composes into its
 * stage's event set: `kind` stays the only discriminator, and no reader branches
 * on a module.
 */
export const retrievalEventSchema = v.object({
  stage: v.literal("retriever"),
  kind: v.literal("retrieval"),
  detail: v.object({
    chunks: v.array(ChunkRefSchema),
  }),
  cost: v.optional(CostRecordSchema),
  /** The stage's wall-clock duration, measured by the runner; a stage with no
   * boundary event carries it in `cost.latencyMs`. */
  durationMs: v.optional(v.pipe(v.number(), v.minValue(0))),
  at: v.pipe(v.number(), v.integer()),
});

export const filterRelaxedEventSchema = v.object({
  stage: v.literal("retriever"),
  kind: v.literal("filter_relaxed"),
  detail: v.object({
    /**
     * The inferred filter dimensions a search gave up because they matched
     * nothing, and the values it gave up (a bare string or a list — both
     * parse). One dimension per probe, so the effective record is `intended −
     * every ADOPTED drop before it`; the retry is traced, never silent.
     */
    dropped: v.record(
      v.string(),
      v.union([v.string(), v.pipe(v.array(v.pipe(v.string(), v.minLength(1))), v.minLength(1))]),
    ),
    /** The filter record the retry ran with, carried so a reader need not
     * replay the event order. */
    retained: v.optional(
      v.record(v.string(), v.pipe(v.array(v.pipe(v.string(), v.minLength(1))), v.minLength(1))),
    ),
    /**
     * Whether the drop was KEPT: only a drop that returns hits is adopted, so
     * `false` is a probe that changed nothing. Naming every live dimension is
     * the record-level last resort.
     */
    adopted: v.optional(v.boolean()),
    /** Which embedding track the relaxation applied to. */
    track: v.pipe(v.string(), v.minLength(1)),
    /** Hits the relaxed retry returned; `0` means the drop did not help. */
    hits: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  }),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

export const scopeExpansionEventSchema = v.object({
  /** A deterministic scope expansion: the retriever added a bounded set of
   * children of a domain-named scope. `key`/`value` are opaque. */
  stage: v.literal("retriever"),
  kind: v.literal("scope_expansion"),
  detail: v.object({
    key: v.pipe(v.string(), v.minLength(1)),
    value: v.pipe(v.string(), v.minLength(1)),
    /** Children added; the configured cap; whether the budget this read was given
     * stopped children the caller did not already hold. A child already held is
     * read but not added, and does not raise the flag. `remaining` is the budget
     * this read was given — the completion shares the configured cap with the
     * named read, which spends first — and a completion target that budget never
     * reached adds nothing, raises the flag, and names its `skipped` reason. */
    returned: v.pipe(v.number(), v.integer(), v.minValue(0)),
    cap: v.pipe(v.number(), v.integer(), v.minValue(0)),
    remaining: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
    truncated: v.boolean(),
    skipped: v.optional(v.picklist(["budget"])),
  }),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

export const neighbourExpansionEventSchema = v.object({
  /** A deterministic neighbourhood expansion: the retriever added the children
   * neighbouring the verses already in context; `anchors` are the ids the read
   * was keyed on, in its priority order. */
  stage: v.literal("retriever"),
  kind: v.literal("neighbour_expansion"),
  detail: v.object({
    anchors: v.array(v.pipe(v.string(), v.minLength(1))),
    /** Children added; the configured radius, cap, and truncation flag. This cap
     * bounds the chunks that reach the context, so the flag says the read offered
     * more neighbours outside it than the cap could add — not that the read was
     * cut short by rows the caller already held. */
    returned: v.pipe(v.number(), v.integer(), v.minValue(0)),
    radius: v.pipe(v.number(), v.integer(), v.minValue(0)),
    cap: v.pipe(v.number(), v.integer(), v.minValue(0)),
    truncated: v.boolean(),
  }),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

/**
 * The `rerank` trace event variant: a decision-model reorder of the retrieval
 * candidates, recorded before the assembler lays the context out (ADR-0042's
 * seam applied to retrieval).
 *
 * **What the event means.** The retriever's fused candidates were offered to
 * the decision model as one `Choice` question; `outcome: "applied"` means the
 * returned distribution reordered them, and `outcome: "preserved"` means the
 * fused order stands unchanged. Preserved is the fail-open verdict for every
 * way the rerank can go wrong — a vendor failure or thrown defect, an
 * unreadable answer, an answer inconsistent with its own distribution, and a
 * candidate list too short to rank — so a trace carrying it says the reorder
 * did not happen, not that it was judged unnecessary. Its `reason` names the
 * rule that fired. Both outcomes are first-class content; the call's spend
 * rides on the sibling `llm_call` event, exactly as the reviewer pre-gate's
 * does.
 *
 * **Reading it.** `items` is in REQUEST order — the fused order the model saw —
 * so `index` is the candidate's rank before and `rankAfter` its rank within the
 * fused block after. A caller-labelled chunk (one carrying `origin`) is never
 * reordered and keeps its position, so on a list where arms are interleaved a
 * fused candidate's list position can differ from `rankAfter`. `fusedScore` is
 * the RRF score retrieval gave it; `rerankScore` is the decision model's
 * per-candidate probability. Both are recorded so a tuning pass can read the
 * reorder from the trace alone, without re-running a vendor that may have
 * changed. `rerankScore` is absent on a preserved event: an unusable answer is
 * not partially trusted.
 */
export const rerankEventSchema = v.object({
  stage: v.literal("retriever"),
  kind: v.literal("rerank"),
  detail: v.object({
    /** Caller-supplied label for this pass (e.g. "rerank"). */
    purpose: v.optional(v.pipe(v.string(), v.minLength(1))),
    /** `applied` = the distribution reordered the candidates; `preserved` =
     * the fused order stands (fail-open). */
    outcome: v.picklist(["applied", "preserved"]),
    /**
     * Why the fused order was preserved — absent on an applied outcome, like
     * the decision event's escalation reason. Closed, generic vocabulary, one
     * value per rule: fewer than two candidates to rank (`too_few_candidates`
     * — the items say whether there were none or one), a typed vendor failure
     * (`vendor_failure`), a thrown defect (`thrown`), a missing or non-Choice
     * answer (`non_choice`), a candidate probability absent or outside 0..1
     * (`missing_probability`), a choice that is not a candidate key
     * (`choice_outside_options`), a choice past the offered range
     * (`out_of_range_choice`), or a choice that is not a positive maximum of
     * its own distribution (`choice_not_argmax`).
     */
    reason: v.optional(
      v.picklist([
        "too_few_candidates",
        "vendor_failure",
        "thrown",
        "non_choice",
        "missing_probability",
        "choice_outside_options",
        "out_of_range_choice",
        "choice_not_argmax",
      ]),
    ),
    /** Per-candidate provenance, in request (fused) order. */
    items: v.array(
      v.object({
        /** The candidate's position in the request — its fused rank, 0-based. */
        index: v.pipe(v.number(), v.integer(), v.minValue(0)),
        /** The candidate's identity in the request (the retrieved chunk id). */
        key: v.pipe(v.string(), v.minLength(1)),
        /** The RRF score the candidate entered the rerank with. */
        fusedScore: v.optional(v.number()),
        /** The decision model's probability for this candidate, 0..1. */
        rerankScore: v.optional(v.pipe(v.number(), v.minValue(0), v.maxValue(1))),
        /** The candidate's rank within the fused block after an applied
         * reorder, 0-based; absent when the fused order was preserved. A
         * labelled chunk is not part of this block, so the position in the
         * returned list can differ where arms are interleaved. */
        rankAfter: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
      }),
    ),
  }),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

export const retrievalEventSchemas = [
  retrievalEventSchema,
  filterRelaxedEventSchema,
  scopeExpansionEventSchema,
  neighbourExpansionEventSchema,
  rerankEventSchema,
] as const;
