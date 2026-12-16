import * as v from "valibot";
import { sourceRoutingDetailSchema } from "./trace-source-routing";

/**
 * One chunk reference in the user-facing Trace frame: the persisted
 * `retrieval` event's provenance (fused score, both channel ranks, the
 * reranker's score, the opaque `origin` label) plus the server-joined display
 * title and — on the technical layer — the parent's row identity and
 * machine-written section summary. The top "sources cited" layer reuses the
 * shape with the provenance fields absent and the citation label set: it lists
 * the sources the answer actually used, not every passage retrieval put in
 * context.
 *
 * `source` is joined by chunk id — a missing row renders by id, never a
 * fabricated title. `rerankScore` sits beside `score` because the panel lists
 * the retrieval order — guarantee-led, then reranked — not a fused score order.
 */
export const ChatTraceChunkSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  /**
   * The citation label the answer wrote for this source (`QS. 2:255`,
   * `HR. Bukhari no. 573`), set on a cited-source row only. A technical-layer
   * row is a consulted passage and carries no label, even when the answer
   * cited it: that list explains retrieval, not the answer's references.
   */
  label: v.optional(v.pipe(v.string(), v.minLength(1))),
  source: v.optional(v.pipe(v.string(), v.minLength(1))),
  /**
   * The chunk's parent row id, when the server resolved the row: the panel uses
   * it only to render the parent's section summary once per parent section,
   * never to display it.
   */
  parentId: v.optional(v.pipe(v.string(), v.minLength(1))),
  /**
   * The parent section's machine-written summary, when the parent metadata
   * carries a non-blank one — orientation for the technical layer only, never
   * evidence, never part of the cited-sources layer and never read by the answer
   * path. The stored summaries are written in Indonesian; the panel labels them
   * as AI-written, names that language in the English label, and keeps them
   * visually apart from the source title.
   */
  sectionSummary: v.optional(v.pipe(v.string(), v.minLength(1))),
  score: v.optional(v.number()),
  rankDense: v.optional(v.number()),
  rankSparse: v.optional(v.number()),
  rerankScore: v.optional(v.pipe(v.number(), v.minValue(0), v.maxValue(1))),
  origin: v.optional(v.pipe(v.string(), v.minLength(1))),
});

export type ChatTraceChunk = v.InferOutput<typeof ChatTraceChunkSchema>;

/**
 * One citation the reviewer pre-gate judged, as the persisted `decision` event
 * recorded it: the citation's position in the batched call (`index`), its label
 * (`key`), and the decision model's support probability (`score`). An item with
 * no `score` is one the pre-gate could not judge — the panel reads it as "not
 * judged", never as a zero.
 */
export const ChatTraceReviewerItemSchema = v.object({
  index: v.pipe(v.number(), v.integer(), v.minValue(0)),
  key: v.pipe(v.string(), v.minLength(1)),
  score: v.optional(v.number()),
});

export type ChatTraceReviewerItem = v.InferOutput<typeof ChatTraceReviewerItemSchema>;

/**
 * The reviewer pre-gate's citation-screen verdict (ADR-0042), projected from
 * the persisted `decision` event: `cleared` means every citation cleared the
 * support threshold, `unclear` means the screen could not clear every citation
 * and `reason` says why. The paid reviewer runs on every screened draft either
 * way; the verdict is trace content, not a delivery decision. `threshold` is the support
 * score the outcome was computed against, present only when the event recorded
 * one — a verdict is shown without its number rather than dropped, so an
 * unclear result is never hidden. `items` are the per-citation judgements in
 * request order.
 *
 * `reason` carries the event's own value as an opaque string rather than a
 * picklist here: the vocabulary is the event's, and a value this frame has not
 * learned yet must not make an otherwise readable trace unparsable. The panel
 * labels the values it knows and shows any other verbatim. `unattested` names
 * the items no passage could be shown for, so a verdict that left every row
 * unjudged still says which citations stopped the screen.
 */
export const ChatTraceReviewerSchema = v.object({
  outcome: v.picklist(["cleared", "unclear"]),
  reason: v.optional(v.string()),
  unattested: v.optional(v.array(v.pipe(v.string(), v.minLength(1)))),
  threshold: v.optional(v.number()),
  items: v.array(ChatTraceReviewerItemSchema),
});

export type ChatTraceReviewer = v.InferOutput<typeof ChatTraceReviewerSchema>;

/**
 * One citation the deterministic reviewer gate compared under a different corpus
 * label: the label the draft wrote (a citation address written by name) and the
 * numeric labels the gate compared it as, in declared order. Projected from the
 * persisted `citation_resolution` event; the panel shows the written label
 * beside the labels the gate compared it as, so the mapping the gate applied is
 * visible to the reader rather than silent.
 */
export const ChatTraceCitationResolutionSchema = v.object({
  written: v.pipe(v.string(), v.minLength(1)),
  labels: v.pipe(v.array(v.pipe(v.string(), v.minLength(1))), v.minLength(1)),
});

export type ChatTraceCitationResolution = v.InferOutput<typeof ChatTraceCitationResolutionSchema>;

/**
 * One model that served the answer, with the short roles its calls served.
 * `id` is the opaque `model_configs` identity; `roles` are product vocabulary
 * (the API assigns them from the call's stage and purpose), so the panel can
 * say what the model did — `router`, `generator`, `embedding`, `reranker`,
 * `citation_check`, `reviewer` — instead of showing a bare id. One entry per model, roles
 * in first-call order and deduplicated, so a model that serves two stages is
 * still one row; the panel labels the roles it knows and shows any other
 * verbatim.
 */
export const ChatTraceModelSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  roles: v.array(v.pipe(v.string(), v.minLength(1))),
});

export type ChatTraceModel = v.InferOutput<typeof ChatTraceModelSchema>;

/**
 * The user-facing Trace payload: how an answer was built, in two layers, both
 * derived SERVER-SIDE from the answer's persisted trace (`answer_traces`) — the
 * client renders the frame, never reconstructing pipeline machinery. The top
 * `sources` layer lists the sources the answer cited in plain language
 * (citation order, deduplicated) — the final references a reader can check
 * against the answer; `technical` carries the router intent, the sub-queries,
 * the scored chunks, the models that served the answer (opaque `modelId`
 * strings from `model_configs`, each with the short roles it served), the
 * reviewer pre-gate's verdict, the named-surah citation resolutions the
 * deterministic gate applied, and the refusal the run settled on when the
 * trace recorded one. Emitted live as the
 * SSE `trace` frame (after `citations`, before `done`) and per assistant
 * message on the rehydration transcript; `messageId` names the message it
 * renders for, in both views.
 */
export const ChatTraceFrameSchema = v.object({
  messageId: v.pipe(v.string(), v.minLength(1)),
  /** The sources the answer cited, in citation order, deduplicated. */
  sources: v.array(ChatTraceChunkSchema),
  technical: v.object({
    intent: v.optional(v.pipe(v.string(), v.minLength(1))),
    confidence: v.optional(v.number()),
    /**
     * The routing decision: which source types the route selected and the
     * metadata filter record retrieval should run with, projected verbatim from
     * the persisted trace's `source_routing` event. Opaque strings — the domain
     * pack owns what a source type or a filter dimension means. An empty
     * `sources` list is a decision ("every source was in play"), never
     * "unknown". `relaxed` names the dimensions the run gave up on the trace's
     * `filter_relaxed` events, so the effective record is `filters − relaxed`;
     * a relaxed run would otherwise show a filter the search had already given
     * up. Shared with the trace variant's schema — only the drop list, which
     * lives on the retriever's events, is declared here.
     */
    routing: v.optional(
      v.object({
        ...sourceRoutingDetailSchema.entries,
        relaxed: v.optional(
          v.array(
            v.object({
              key: v.pipe(v.string(), v.minLength(1)),
              values: v.pipe(v.array(v.pipe(v.string(), v.minLength(1))), v.minLength(1)),
            }),
          ),
        ),
      }),
    ),
    subQueries: v.array(v.pipe(v.string(), v.minLength(1))),
    chunks: v.array(ChatTraceChunkSchema),
    /** Distinct models in first-call order, each with the roles it served. */
    models: v.array(ChatTraceModelSchema),
    /** The reviewer pre-gate's verdict, when the persisted trace recorded one. */
    reviewer: v.optional(ChatTraceReviewerSchema),
    /**
     * The named-surah citation resolutions the deterministic gate applied, when
     * the persisted trace recorded a `citation_resolution` event: each drafted
     * label beside the numeric corpus labels the gate compared it as. Absent when
     * the gate applied no mapping, so absence is "the draft's citations were
     * compared as written", never an empty claim.
     */
    citationResolutions: v.optional(
      v.pipe(v.array(ChatTraceCitationResolutionSchema), v.minLength(1)),
    ),
    /**
     * The refusal the run settled on, when its trace recorded one — the answer
     * the reader is looking at is the product's own text or a declined draft, and
     * this is the record of why. `trigger` is an OPAQUE string for the same reason
     * a source type is: the domain pack owns the vocabulary, and the panel
     * localizes the term it recognizes. It stays optional because a trace
     * persisted before the vocabulary carries the event without one, and a trigger
     * this frame has not learned yet must still be shown rather than dropped.
     * `stage` records the answer slot the delivered text occupies, so a
     * reconstruction can tell a draft that was itself the refusal from product
     * copy that replaced it; the panel renders the trigger's localized reason and
     * does not print the stage. Absent on every answer that is not a refusal —
     * absence is "this is an answer", never "unknown".
     */
    refusal: v.optional(
      v.object({
        stage: v.pipe(v.string(), v.minLength(1)),
        trigger: v.optional(v.pipe(v.string(), v.minLength(1))),
      }),
    ),
  }),
});

export type ChatTraceFrame = v.InferOutput<typeof ChatTraceFrameSchema>;
