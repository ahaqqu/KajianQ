import * as v from "valibot";
import { evidenceEventSchemas } from "./trace-evidence";
import { CALLER_PRIORITY_K, CostRecordSchema, SEARCH_HITS_TRACE_LIMIT } from "./trace-primitives";
import { retrievalEventSchemas } from "./trace-retrieval";

/**
 * The retriever stage's per-search records: one raw record per sub-query ×
 * embedding-track search (`search_hits`) and the caller's own query's leading rows,
 * which the run guarantees past fusion (`caller_priority`). The stage's other
 * variants are composed beside it: the fused set and its expansions in
 * `./trace-retrieval`, the citation-evidence reads in `./trace-evidence`.
 *
 * `retrieverEventSchemas` is the tuple `./trace-events` composes into the closed
 * union: `kind` stays the only discriminator, and no reader branches on a module.
 */
/**
 * The `search_hits` trace event variant: one record per sub-query × embedding-
 * track search, carrying the raw list that search returned — distinct from the
 * fused `retrieval` event, which carries the set fusion produced.
 *
 * **Why it exists.** The fused set cannot answer "did the search ever see this
 * row?": a row absent from it may never have been returned, or may have been
 * dropped between the search and the fusion. `hits` is the search's full count
 * and `topHits` the rows it returned, so the two states are distinguishable
 * across the returned list, not only its leading rows. The list is ids and
 * dense ranks only — never text or metadata, because a chunk's text already
 * rides the fused `retrieval` event.
 *
 * **Identity, not text.** `role`/`origin` are the same caller-chosen labels
 * the sub-query's `subquery` event carries; the text is deliberately not
 * repeated. Both are optional because the engine's `SubQuery` carries them
 * optionally; their absence is not a third value.
 *
 * `topHits` is in ascending dense-rank order, read from `rankDense` rather than
 * from the adapter's array order (the seam promises none), and it never claims
 * more rows than `hits`. It is capped at {@link SEARCH_HITS_TRACE_LIMIT} — the
 * store's own per-search bound — so a search cannot persist a truncated record;
 * a search that returned more than its bound fails this parse instead. A search
 * that returned nothing records `hits: 0` with an empty list: "the search saw
 * nothing" is a result, and the record must not read the same as a search that
 * never ran.
 */
export const searchHitsEventSchema = v.object({
  stage: v.literal("retriever"),
  kind: v.literal("search_hits"),
  detail: v.pipe(
    v.object({
      /** The sub-query's caller-chosen role, as on its `subquery` event. */
      role: v.optional(v.pipe(v.string(), v.minLength(1))),
      /** What produced the sub-query, as on its `subquery` event. */
      origin: v.optional(v.pipe(v.string(), v.minLength(1))),
      /** The embedding track this search ran on (opaque label). */
      track: v.pipe(v.string(), v.minLength(1)),
      /** How many rows this search returned before fusion or reranking. */
      hits: v.pipe(v.number(), v.integer(), v.minValue(0)),
      /** The rows this search returned, in ascending dense rank — raw, pre-fusion. */
      topHits: v.pipe(
        v.array(
          v.object({
            id: v.pipe(v.string(), v.minLength(1)),
            /** The row's 1-based dense rank in this search. */
            rankDense: v.pipe(v.number(), v.integer(), v.minValue(1)),
          }),
        ),
        v.maxLength(SEARCH_HITS_TRACE_LIMIT),
      ),
    }),
    // The count and the list are one record: a list longer than the count
    // describes a search that never happened, and it is the pairing every reader
    // of this event relies on to tell "returned nothing" from "returned a sample".
    v.check((detail) => detail.topHits.length <= detail.hits, "topHits cannot exceed hits"),
  ),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

/**
 * The `caller_priority` trace event variant: the caller's own query's leading
 * dense hits, promoted ahead of their fusion rank — out of the rerank's reorder
 * and to the head of their presentation slot in the assembled context.
 *
 * **Why it exists.** Fusion weighs every sub-query list alike, and the router's
 * paraphrases outnumber the caller's single list, so paraphrase rows at a
 * middling rank can outscore the caller's leading row. The caller's words are
 * the one query guaranteed to be in the user's vocabulary, so its strongest
 * rows are a retrieval angle of their own and this record names them.
 *
 * **Identity, not text.** `ids` are chunk ids in the caller list's dense-rank
 * order; the chunk text already rides the `retrieval` event. `k` is the bound
 * the run applied, never more than the contract's ceiling, and `ids` never
 * exceeds it. `alreadyPresent` names the ids the returned set already held;
 * fusion keeps every row a search returned, so a shorter list names a caller hit
 * fusion never returned — the guarantee's inclusion floor is fusion's, and this
 * field is where a break in it shows. The arm reads no store: the caller's own
 * searches already produced this list.
 */
export const callerPriorityEventSchema = v.object({
  stage: v.literal("retriever"),
  kind: v.literal("caller_priority"),
  detail: v.pipe(
    v.object({
      /** The bound the run applied — at most the contract's `CALLER_PRIORITY_K`. */
      k: v.pipe(v.number(), v.integer(), v.minValue(0)),
      /** The guaranteed hits, in the caller list's ascending dense rank. */
      ids: v.pipe(v.array(v.pipe(v.string(), v.minLength(1))), v.maxLength(CALLER_PRIORITY_K)),
      /** Of `ids`, the rows the returned set already carried. */
      alreadyPresent: v.pipe(
        v.array(v.pipe(v.string(), v.minLength(1))),
        v.maxLength(CALLER_PRIORITY_K),
      ),
    }),
    v.check(
      (detail) => detail.alreadyPresent.every((id) => detail.ids.includes(id)),
      "alreadyPresent must name ids in the guaranteed set",
    ),
    v.check((detail) => detail.ids.length <= detail.k, "ids must fit the bound the run applied"),
  ),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

export const retrieverEventSchemas = [
  searchHitsEventSchema,
  callerPriorityEventSchema,
  ...retrievalEventSchemas,
  ...evidenceEventSchemas,
] as const;
