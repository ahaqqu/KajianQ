import type { ChatTraceCitationResolution, Trace, TraceEvent } from "@app/contracts";

/**
 * The refusal record's reader and its projection into the user-facing frame,
 * with the citation-resolution projection beside it. Split out of
 * `chat-trace.ts` for the file-size cap; the frame's other layers stay there.
 */

/** The trace's `refusal` event, or `undefined` when the run settled on an answer. */
export function refusalEventOf(trace: Trace): Extract<TraceEvent, { kind: "refusal" }> | undefined {
  return trace.events.find(
    (event): event is Extract<TraceEvent, { kind: "refusal" }> => event.kind === "refusal",
  );
}

/**
 * True when the trace records a refusal decision — a `refusal` event with its
 * trigger, the same signal the eval harness's refusal detection reads
 * (ADR-0007). ONE owner for "is the delivered text the product's own rather
 * than a draft?": both the citations frame's flag (`chat-citations.ts`) and the
 * route's chunking branch (`chat.ts`) ask it, so the two spellings cannot drift
 * apart. The writer is not always the reviewer: a run whose route carries no
 * question is declined by the runner and records the same event kind, because
 * the fact the kind carries — the user gets product copy, not a model's draft —
 * is the same one.
 *
 * The trigger→delivery map this predicate relies on, stated once here for every
 * reader of it (`chat.ts`'s chunking branch included): a `generator_refusal`
 * returns the draft — the pure refusal unchanged, the hybrid through the Always
 * rules once the paid reviewer has passed it — so the settled text must be
 * chunked; **anything else REPLACES the delivered text with product copy** and
 * must not replay the vendor's deltas. `generator_refusal` is recorded only at
 * that delivery, so a trace carries exactly one `refusal` event. The replacement
 * triggers are `ungrounded_citation` (the deterministic gate), `reviewer_fail`
 * (the paid reviewer, or a hybrid refused because no reviewer could clear it),
 * `asserting_refusal_draft` (the decline backstop), `prompt_echo` (the
 * instruction-echo backstop) and `content_free_decline` (the runner's decline of
 * a route that carries no question at all); adding one keeps this invariant,
 * which is why the route asks this predicate rather than the trigger value. The
 * vocabulary itself has one owner: `RefusalTrigger` in `@app/kajianq-domain`
 * (`chat-refusal.ts`).
 */
export function traceRefused(trace: Trace): boolean {
  return refusalEventOf(trace) !== undefined;
}

/** The projected block: the slot the delivered text occupies, and the trigger. */
export type ProjectedRefusal = { stage: string; trigger?: string };

/**
 * Narrow the persisted event for the frame. The trigger is carried as the
 * opaque string the event recorded — the frame states no vocabulary of its own —
 * and omitted when the event has none, so a pre-vocabulary trace reads as "a
 * refusal with no named trigger" rather than being given a fabricated one.
 */
export function projectRefusal(event: Extract<TraceEvent, { kind: "refusal" }>): ProjectedRefusal {
  const trigger = event.detail?.trigger;
  return {
    stage: event.stage,
    ...(trigger !== undefined && trigger !== "" ? { trigger } : {}),
  };
}

/**
 * The citation resolutions the deterministic reviewer gate applied, projected
 * from the persisted `citation_resolution` event: each drafted label beside the
 * numeric corpus labels the gate compared it as, in the event's order. `undefined`
 * when the run recorded no resolution, so the frame omits the block rather than
 * rendering an empty one. The LAST such event is the current record: events are
 * append-ordered, and a re-entered stage appends rather than replaces.
 */
export function projectCitationResolutions(
  trace: Trace,
): ChatTraceCitationResolution[] | undefined {
  const event = trace.events.findLast(
    (event): event is Extract<TraceEvent, { kind: "citation_resolution" }> =>
      event.kind === "citation_resolution",
  );
  if (event === undefined) return undefined;
  return event.detail.resolutions.map((resolution) => ({
    written: resolution.written,
    labels: [...resolution.labels],
  }));
}
