import * as v from "valibot";

/**
 * The building blocks a trace event is built from: the field schemas (the cost
 * record, the stage vocabulary, a retrieval chunk ref, and the decision screen's
 * record), the closed value vocabularies an event shares (that screen's
 * escalation reasons), and the bounds its lists are held to. Split from
 * `trace.ts` to stay under the agentic-limits line cap and so the event
 * vocabulary can import them without a cycle (an event module that imported
 * `trace.ts` back would be reading schemas before they are initialized). The
 * public surface arrives through `trace.ts` and the package barrel.
 */

/**
 * The closed vocabulary of a **decision-model screen's** escalation reasons, one
 * per situation every adoption can reach: `below_threshold` (a scored item
 * missed the threshold), `no_items` (nothing to judge), `no_passage` (an item
 * carries no passage to judge it against, so no call was made for it),
 * `malformed_answer` (no usable vendor answer for an item), `vendor_failure`
 * (the call itself failed). Generic by design — a stage names its own screen in
 * the event's `purpose`, never here — and closed so a reader of a persisted
 * trace can tell the situations apart without reading the caller's code.
 */
export const DECISION_ESCALATION_REASONS = [
  "below_threshold",
  "no_items",
  "no_passage",
  "malformed_answer",
  "vendor_failure",
] as const;

/**
 * The `decision` event's detail: what the reviewer pre-gate concluded about its
 * fast path, and the per-item verdicts it concluded it on. The event envelope
 * stays with the events; this record and the escalation vocabulary its `reason`
 * draws from are one contract. The pre-gate is the only screen that emits a
 * `decision` event — the rerank and the router record their own event kinds.
 */
export const DecisionDetailSchema = v.object({
  /** Caller-supplied label for the screen (e.g. "citation_support"). */
  purpose: v.optional(v.string()),
  /**
   * What the call concluded about the stage's fast path: `skip` clears it,
   * `escalate` defers to the stage's existing path. Fail-open is caller-side:
   * an unusable answer and a vendor failure both land on `escalate`.
   */
  outcome: v.picklist(["skip", "escalate"]),
  /** Why the call escalated — absent on a `skip`; see `DECISION_ESCALATION_REASONS`. */
  reason: v.optional(v.picklist(DECISION_ESCALATION_REASONS)),
  /** The per-item score threshold the outcome was computed against. */
  threshold: v.optional(v.number()),
  /** Per-item verdicts in request order: `index` the caller's position, `key`
   * its identity in the request, `score` the vendor's answer (absent = no
   * usable answer for that item). */
  items: v.array(
    v.object({
      index: v.pipe(v.number(), v.integer(), v.minValue(0)),
      key: v.pipe(v.string(), v.minLength(1)),
      score: v.optional(v.number()),
    }),
  ),
  /** The labels of the items the screen could not attest; absent when all were. */
  unattested: v.optional(v.array(v.pipe(v.string(), v.minLength(1)))),
});

/**
 * Cost attribution for a single LLM/embedding call. Model identity arrives as
 * an opaque string resolved from `model_configs` at wiring time — contracts
 * never name a vendor or model (ADR-0009).
 */
export const CostRecordSchema = v.object({
  modelId: v.pipe(v.string(), v.minLength(1)),
  tokensIn: v.pipe(v.number(), v.integer(), v.minValue(0)),
  tokensOut: v.pipe(v.number(), v.integer(), v.minValue(0)),
  latencyMs: v.pipe(v.number(), v.minValue(0)),
  /** Computed monetary cost in micro-USD to keep integer arithmetic exact. */
  costMicroUsd: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /**
   * True when tokens were estimated (e.g. a vendor that reports no streamed
   * usage) rather than metered — a trace must never present an estimate as
   * metered (ADR-0022). Optional so pre-existing records stay readable;
   * absent means metered.
   */
  estimated: v.optional(v.boolean()),
});

export type CostRecord = v.InferOutput<typeof CostRecordSchema>;

/**
 * Pipeline stages of the DARS engine (ADR-0005). Generic on purpose: domain
 * specifics (metadata filters, labels, prompt templates) arrive as typed event
 * payloads, never as engine-named concepts.
 */
export const StageSchema = v.picklist([
  "router",
  "retriever",
  "assembler",
  "generator",
  "reviewer",
  "ingest",
  "eval",
]);

export type Stage = v.InferOutput<typeof StageSchema>;

/**
 * A retrieved-chunk reference inside a `retrieval` event (ADR-0007). Carries
 * the chunk's dense rank plus the fused score so the Trace panel can show
 * retrieval provenance per chunk.
 */
export const ChunkRefSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  score: v.optional(v.number()),
  rankDense: v.optional(v.number()),
  /** A sparse-rank slot; no producer sets it. */
  rankSparse: v.optional(v.number()),
  /**
   * The reranker's score for this chunk when a rerank pass ran and applied —
   * 0..1, the decision model's per-candidate probability. Recorded BESIDE
   * `score` (the fused score) rather than replacing it, so a trace reader can
   * compare the two and tune the rerank from the trace alone; absent means no
   * rerank reordered this chunk.
   */
  rerankScore: v.optional(v.pipe(v.number(), v.minValue(0), v.maxValue(1))),
  /** Why this chunk is in the set: an opaque caller label. Absent = no rule
   * labelled it, which is the fused tracks' ordinary shape, so older traces stay
   * readable. A label can name a path that added the chunk (ADR-0045) or a rule
   * that promoted a fused row and marked its provenance (ADR-0062). */
  origin: v.optional(v.pipe(v.string(), v.minLength(1))),
});

/** The persisted trace's retrieval ref shape (the one owner). */
export type ChunkRef = v.InferOutput<typeof ChunkRefSchema>;

/**
 * The most chunk ids one search's trace record can carry. It is the retriever's
 * default per-track search size, and therefore the whole list a serving search
 * returns: a store's `limit` bounds `hits`, and the writer records every row it
 * returned, so no row the search saw is absent from its record by truncation.
 * The schema refuses a longer list, so the bound is the contract's, not a
 * writer's convention; a search configured with a larger `limit` must move this
 * value with it (a longer list fails the parse) rather than truncate silently.
 */
export const SEARCH_HITS_TRACE_LIMIT = 10;

/** The most transmission rows the trace record carries per child. */
export const CHAIN_EVIDENCE_TRACE_LIMIT = 8;

/**
 * The most of the caller's own leading dense hits the caller-priority guarantee
 * may carry into the context, and the default the retriever applies. Small on
 * purpose: these are the caller's strongest rows, not a second fused block, and
 * every one of them is kept out of the rerank's reorder and leads its
 * presentation slot.
 *
 * It is a **ceiling**, not only a convention: a `caller_priority` record naming
 * more ids fails the parse, so a run configured with a larger bound must not
 * write one. The retriever's `callerPriorityK` knob therefore defaults to this
 * value and the composition root refuses a larger one as a typed config failure
 * — the trace never fails to parse on a value the config allowed through.
 */
export const CALLER_PRIORITY_K = 3;
