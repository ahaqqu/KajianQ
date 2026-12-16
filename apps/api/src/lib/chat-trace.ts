import {
  type ChatTraceChunk,
  type ChatTraceFrame,
  type ChunkRef,
  type Trace,
  type TraceEvent,
} from "@app/contracts";
import type { DocChildById, RagStore } from "@app/infra";
import { CITATION_SUPPORT_PURPOSE, type StoreBridge } from "@app/kajianq-domain";
import { traceModelsOf } from "./chat-trace-models";
import { projectRefusal, refusalEventOf } from "./chat-trace-refusal";
export {
  citationEvidenceFor,
  citedSourcesOf,
  narratorFetcher,
  narratorNamesOrEmpty,
  recordedEvidence,
  type CitedRow,
  type CitationEvidence,
  type NarratorNames,
  type NarratorSource,
  type RecordedEvidence,
} from "./chat-frame-evidence";

/**
 * The user-facing Trace frame (ADR-0007) — the invariant this module owns:
 * **the panel is derived from the persisted answer trace, never reconstructed
 * client-side.** Both layers come from the trace's own typed events; the only
 * store join is the display title and the parent's opaque metadata, resolved by
 * the same chunk ids the trace references. The technical layer takes the parent's
 * machine-written section summary from that metadata as orientation only: the
 * cited-sources layer and every answer-path stage (assembler, generator prompt,
 * citations frame, citation validator) never read it. The client renders the
 * frame or nothing — it never interprets raw trace events (the same posture the
 * citations frame takes, ADR-0040).
 *
 * Degradation is honest by omission: a chunk row (or its title) that fails to
 * resolve simply loses its `source` field and renders by id — the panel never
 * invents display data.
 */

/** Display-data fetcher over the store seam (the bridge stays at the edge). */
export type CitationChunkSource = (ids: readonly string[]) => Promise<readonly DocChildById[]>;

/** One cited source's display passage: the chunk's canonical text and, when it has
 * one, its translation layer. The key is the chunk id the frame's source list names,
 * so a reviewer reading offline can join label and text without a store. */
export type CitedPassage = { arabic: string; translation?: string };

/** The cited sources' passages, keyed by chunk id. Only cited sources are carried,
 * so the map and the frame's source list always describe one set. */
export function citedPassagesOf(
  sources: readonly ChatTraceChunk[],
  chunksById: ReadonlyMap<string, DocChildById>,
): Record<string, CitedPassage> {
  const passages: Record<string, CitedPassage> = {};
  for (const source of sources) {
    const chunk = chunksById.get(source.id);
    if (chunk === undefined) continue;
    passages[source.id] = {
      arabic: chunk.textAr,
      ...(chunk.textId !== null && chunk.textId !== "" ? { translation: chunk.textId } : {}),
    };
  }
  return passages;
}

export type Warn = (msg: string, fields?: Record<string, string | number | boolean | null>) => void;

export function chunkFetcher(
  store: Pick<RagStore, "getDocChildrenByIds">,
  runStore: StoreBridge,
): CitationChunkSource {
  return async (ids) => runStore(store.getDocChildrenByIds(ids));
}

/** The trace's retrieval chunk refs, in retrieval order, deduplicated by id. */
export function traceChunkRefs(trace: Trace): ChunkRef[] {
  const refs: ChunkRef[] = [];
  const seen = new Set<string>();
  for (const event of trace.events) {
    if (event.kind !== "retrieval") continue;
    for (const ref of event.detail.chunks) {
      if (seen.has(ref.id)) continue;
      seen.add(ref.id);
      refs.push(ref);
    }
  }
  return refs;
}

export function traceChunkIds(trace: Trace): string[] {
  return traceChunkRefs(trace).map((ref) => ref.id);
}

/**
 * Re-exported so this module stays the one import site for the frame, the
 * citations flag and the route's chunking branch. The reader lives in
 * `chat-trace-refusal.ts` with the projection it serves.
 */
export { projectRefusal, refusalEventOf, traceRefused } from "./chat-trace-refusal";

/** The chunk's display title, when the store row resolves with a non-empty one. */
function sourceTitleOf(row: DocChildById | undefined): string | undefined {
  const title = row?.parentTitle;
  return typeof title === "string" && title.trim() !== "" ? title : undefined;
}

/** The parent's machine-written section summary when its opaque metadata carries
 * a non-blank one. Only the technical trace layer reads it; the answer path never does. */
function sectionSummaryOf(row: DocChildById | undefined): string | undefined {
  const summary = row?.parentMetadata?.["summary"];
  return typeof summary === "string" && summary.trim() !== "" ? summary : undefined;
}

function toTechnicalChunk(
  ref: ChunkRef,
  chunksById: ReadonlyMap<string, DocChildById>,
): ChatTraceChunk {
  const row = chunksById.get(ref.id);
  const source = sourceTitleOf(row);
  const sectionSummary = sectionSummaryOf(row);
  return {
    id: ref.id,
    ...(source !== undefined ? { source } : {}),
    // The parent identity the panel groups siblings by, so a section's summary renders once.
    ...(row !== undefined ? { parentId: row.parentId } : {}),
    ...(sectionSummary !== undefined ? { sectionSummary } : {}),
    ...(ref.score !== undefined ? { score: ref.score } : {}),
    ...(ref.rankDense !== undefined ? { rankDense: ref.rankDense } : {}),
    ...(ref.rankSparse !== undefined ? { rankSparse: ref.rankSparse } : {}),
    // The decision model's probability, when a rerank applied: the panel lists the
    // retrieval order — led by the caller-priority guarantee — and this number
    // explains the fused block's order within it, beside the fused score. The
    // assembled prompt re-sorts by presentation slot, so neither number is a
    // prompt position.
    ...(ref.rerankScore !== undefined ? { rerankScore: ref.rerankScore } : {}),
    // The ref's opaque origin label, when the trace carries one: a chunk an arm
    // added has no score or channel ranks, so this field is the only thing that
    // tells the panel why it is in context; a promoted fused row says so too
    // (ADR-0062) rather than reading as an addition.
    ...(ref.origin !== undefined ? { origin: ref.origin } : {}),
  };
}

/** The reviewer pre-gate's own decision record, narrowed for its detail shape. */
type ReviewerDecision = Extract<TraceEvent, { kind: "decision" }>;

function isReviewerDecision(event: TraceEvent): event is ReviewerDecision {
  return (
    event.kind === "decision" &&
    event.stage === "reviewer" &&
    event.detail.purpose === CITATION_SUPPORT_PURPOSE
  );
}

/**
 * Pure core: derive the two-layer Trace frame from a persisted trace, the display
 * rows of the trace's chunks, and the answer's cited sources. A PURE refusal's
 * trace carries no retrieval events, so its frame is legitimately empty (the UI
 * says "no sources were recorded" — honest, not an error). A HYBRID refusal is a
 * refusal recorded over a partial answer, so it carries the retrieval refs that
 * answer was built from and its panel is populated — the panel reports what the
 * answer used, never whether the run decided to refuse. Parsed against the
 * contract by the callers, exactly as the citations derivation is. The live
 * route's combined entry (one shared store read for both frames) is
 * `answerFramesFor` in `chat-citations.ts` — this module stays below it in the
 * import graph.
 */
export function deriveTraceFrame(input: {
  trace: Trace;
  messageId: string;
  chunksById: ReadonlyMap<string, DocChildById>;
  /**
   * The answer's cited sources, in citation order — the frame's top layer. They
   * are derived beside the citations frame (`citedSourcesOf`, once per answer), so
   * the panel can never list a source the answer did not cite.
   */
  citedSources: readonly ChatTraceChunk[];
}): ChatTraceFrame {
  const { trace, messageId, chunksById } = input;
  const refs = traceChunkRefs(trace);
  const intentEvent = trace.events.find((event) => event.kind === "intent");
  const subQueries = trace.events
    .filter(
      (event): event is Extract<typeof event, { kind: "subquery" }> => event.kind === "subquery",
    )
    .map((event) => event.detail.text);
  const models = traceModelsOf(trace);
  // The routing decision, projected verbatim from the persisted trace:
  // which sources the route selected and the filter record it decided retrieval
  // should run with. Opaque strings — this module names neither a source type
  // nor a filter dimension. Absent on traces persisted before the event
  // existed, and on a trace with no routing event the frame omits the block
  // rather than claiming "no sources were searched" (an EMPTY `sources` list
  // says that, explicitly).
  const routingEvent = trace.events.find((event) => event.kind === "source_routing");
  // ... and the dimensions the run actually GAVE UP, from the retriever's own
  // `filter_relaxed` events. Without them the block shows a filter the search had
  // already dropped, so a hint the store did not honour reads as a filter that
  // ran. `adopted: false` is a probe that changed nothing (machinery, not a
  // relaxation); an absent `adopted` is a trace persisted before probing, where
  // every recorded drop was applied.
  const relaxed: { key: string; values: string[] }[] = [];
  for (const event of trace.events) {
    if (event.kind !== "filter_relaxed" || event.detail.adopted === false) continue;
    for (const [key, values] of Object.entries(event.detail.dropped)) {
      if (relaxed.some((entry) => entry.key === key)) continue;
      relaxed.push({ key, values: [...(typeof values === "string" ? [values] : values)] });
    }
  }
  // The reviewer pre-gate's verdict (ADR-0042), projected from its own `decision`
  // event. The pre-gate is the reviewer stage's `citation_support` screen, and the
  // stage can host another screen later, so the purpose pins the pre-gate's event.
  // The pre-gate records one decision per answer — one batched call inside the
  // reviewer stage's single entry — so the LAST such decision is the current
  // verdict: events are append-ordered, and a re-entered stage appends rather than
  // replaces. The threshold rides along only when the event recorded one: a verdict
  // without its number is still shown, never dropped or shown against a fabricated
  // threshold. Absent when the run never reached the pre-gate (a refusal, a
  // validator failure, an unwired decider) — absence is never "cleared".
  const reviewerEvent = trace.events.findLast(isReviewerDecision);
  // The refusal the run settled on, when it recorded one — the reason a reader
  // is looking at product copy or a declined draft instead of an answer. The
  // block's presence is the signal: it is omitted on a real answer, never
  // emitted empty, so "an answer" and "a refusal with no recorded trigger"
  // stay distinguishable.
  const refusalEvent = refusalEventOf(trace);
  return {
    messageId,
    sources: [...input.citedSources],
    technical: {
      ...(intentEvent !== undefined
        ? {
            intent: intentEvent.detail.intent,
            ...(intentEvent.detail.confidence !== undefined
              ? { confidence: intentEvent.detail.confidence }
              : {}),
          }
        : {}),
      ...(routingEvent !== undefined
        ? {
            routing: {
              ...routingEvent.detail,
              ...(relaxed.length > 0 ? { relaxed } : {}),
            },
          }
        : {}),
      subQueries,
      chunks: refs.map((ref) => toTechnicalChunk(ref, chunksById)),
      models,
      ...(reviewerEvent !== undefined
        ? {
            reviewer: {
              outcome: reviewerEvent.detail.outcome,
              ...(reviewerEvent.detail.reason !== undefined
                ? { reason: reviewerEvent.detail.reason }
                : {}),
              ...(reviewerEvent.detail.unattested !== undefined
                ? { unattested: reviewerEvent.detail.unattested }
                : {}),
              ...(reviewerEvent.detail.threshold !== undefined
                ? { threshold: reviewerEvent.detail.threshold }
                : {}),
              items: reviewerEvent.detail.items,
            },
          }
        : {}),
      ...(refusalEvent !== undefined ? { refusal: projectRefusal(refusalEvent) } : {}),
    },
  };
}

/**
 * The shared degrade-and-derive fetch: resolve display rows for the given
 * chunk ids, degrading to an EMPTY map on failure — never a fabricated one —
 * with the caller's structured warning. Owner module for the helper the
 * citations derivation shares.
 */
export async function chunksByIdOrEmpty(input: {
  ids: readonly string[];
  fetchChunks: CitationChunkSource;
  warn: Warn;
  warnKey: string;
  warnFields: Record<string, string | number | boolean | null>;
}): Promise<ReadonlyMap<string, DocChildById>> {
  try {
    const chunks = await input.fetchChunks(input.ids);
    return new Map<string, DocChildById>(chunks.map((c) => [c.id, c]));
  } catch (err) {
    // Degrade honestly: no titles, not wrong titles. Ops sees why.
    input.warn(input.warnKey, {
      ...input.warnFields,
      error: err instanceof Error ? err.message : String(err),
    });
    return new Map<string, DocChildById>();
  }
}
