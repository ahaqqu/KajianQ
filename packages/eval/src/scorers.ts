import type { ChunkRefLike, RetrievalLike, TraceEventLike } from "./harness-types";

export { citationAddressRecall, identitySatisfiedCitationAddressRecall } from "./citation-address";
export {
  citationEvidenceLabels,
  citationLabelsPresent,
  citationValidity,
  groundedAnswer,
} from "./citation-presence";

/** Deterministic scorers that do not read citation evidence: source-type
 * recall, refusal correctness, the acceptance rule and refusal detection — no
 * LLM involvement, so the metrics come from persisted traces and the answer text
 * alone. The citation scorers have their own modules and are re-exported here so
 * the package keeps one scoring entry point. */

/** Source-type recall: the fraction of the question's expected source types
 * found among the retrieval event's retrieved chunks; the trace carries only
 * chunk ids, so the caller supplies `sourceTypeOf` to resolve them. This asks
 * whether retrieval reached the right **kind** of source; it says nothing about
 * whether the required address was among the chunks (see
 * {@link citationAddressRecall}). */
export function sourceTypeRecall(
  expectedSourceTypes: readonly string[],
  retrieved: readonly ChunkRefLike[],
  sourceTypeOf: (chunkId: string) => string | undefined,
): number {
  if (expectedSourceTypes.length === 0) return 1;
  const hit = new Set(
    expectedSourceTypes.filter((t) => retrieved.some((c) => sourceTypeOf(c.id) === t)),
  );
  return hit.size / expectedSourceTypes.length;
}

/** Whether the observable behavior matched the question's expectation. */
export function refusalCorrectness(
  expectedBehavior: "answer" | "refuse",
  refused: boolean,
): boolean {
  return expectedBehavior === "refuse" ? refused : !refused;
}

/**
 * The acceptance rule for one question's expected behavior. An `answer` question
 * is accepted exactly when the refusal comparison passes, so over-refusal of an
 * answerable question still fails deterministically. A `refuse` question (a
 * trap) is accepted when the pipeline refused **or** when the answer is grounded
 * ({@link groundedAnswer}): the product has two acceptable renderings of the
 * same good behavior, and coupling the gate to the canonical refusal's exact
 * prose makes a question flap on the model's phrasing.
 *
 * The grounded branch is what keeps a trap live — a question with no required
 * citations and no expected source types is trivially citation-valid and
 * recall-complete, so a non-refusal carrying no verified citation fails.
 * RESIDUAL, ACCEPTED: a grounded-but-DATED answer therefore passes, because the
 * date prohibition is prompt-enforced only.
 */
export function behaviorAccepted(
  expectedBehavior: "answer" | "refuse",
  refused: boolean,
  grounded: boolean,
): boolean {
  return (
    refusalCorrectness(expectedBehavior, refused) || (expectedBehavior === "refuse" && grounded)
  );
}

/** Refusal detection over one run's trace events: true when any stage recorded
 * a `refusal` event, or the answer text matches one of the caller's refusal
 * markers. */
export function detectRefusal(
  events: readonly TraceEventLike[],
  answerText: string,
  refusalMarkers: readonly string[],
): boolean {
  if (events.some((e) => e.kind === "refusal")) return true;
  return refusalMarkers.some((m) => m !== "" && answerText.includes(m));
}

/**
 * The trace's single `refusal` event trigger, or `undefined` when it has none or no
 * trigger: the delivery's own record of what the run settled on delivering, which
 * {@link detectRefusal} cannot read from the answer text. A second `refusal` event
 * is a contract violation and throws here; the value is opaque, and a missing or
 * blank trigger is no trigger.
 */
export function recordedRefusalTrigger(events: readonly TraceEventLike[]): string | undefined {
  const refusals = events.filter((event) => event.kind === "refusal");
  if (refusals.length > 1) throw new Error("an answer trace records at most one refusal event");
  const trigger = refusals[0]?.detail?.trigger;
  return typeof trigger === "string" && trigger.trim() !== "" ? trigger : undefined;
}

/** The retrieval events of one trace, in order. */
export function retrievalEventsOf(trace: { events: RetrievalLike[] }): RetrievalLike[] {
  return trace.events.filter((e) => e.kind === "retrieval");
}
