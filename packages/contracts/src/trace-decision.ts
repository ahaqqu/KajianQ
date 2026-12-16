import * as v from "valibot";

/**
 * The decision screen's detail record: what the screen concluded about the
 * draft's citations, and the per-item verdicts it concluded it on — with the
 * closed vocabulary its `reason` draws from. The `decision` event envelope that
 * carries this record is composed in `./trace-answer`.
 */

/**
 * The closed vocabulary of a **decision-model screen's** unclear reasons, one
 * per situation every adoption can reach: `below_threshold` (a scored item
 * missed the threshold), `no_items` (nothing to judge), `no_passage` (an item
 * carries no passage to judge it against, so no call was made for it),
 * `malformed_answer` (no usable vendor answer for an item), `vendor_failure`
 * (the call itself failed). Generic by design — a stage names its own screen in
 * the event's `purpose`, never here — and closed so a reader of a persisted
 * trace can tell the situations apart without reading the caller's code.
 */
export const DECISION_SCREEN_REASONS = [
  "below_threshold",
  "no_items",
  "no_passage",
  "malformed_answer",
  "vendor_failure",
] as const;

/**
 * The decision screen's outcome. `skip` and `escalate` are the pre-rename
 * spellings of `cleared` and `unclear`; persisted traces still carry them, so
 * the reader maps them into the current vocabulary and new events never write
 * the legacy names.
 */
const DecisionOutcomeSchema = v.pipe(
  v.picklist(["cleared", "unclear", "skip", "escalate"]),
  v.transform((outcome) => {
    if (outcome === "skip") return "cleared" as const;
    if (outcome === "escalate") return "unclear" as const;
    return outcome;
  }),
);

export const DecisionDetailSchema = v.object({
  /** Caller-supplied label for the screen (e.g. "citation_support"). */
  purpose: v.optional(v.string()),
  /**
   * What the screen concluded about the items it judged: `cleared` means every
   * item met its threshold, `unclear` means it could not clear every item and
   * `reason` says which situation applied. The value is the screen's own
   * verdict, never a routing instruction — a stage decides what its screen's
   * result earns.
   */
  outcome: DecisionOutcomeSchema,
  /** Why the screen did not clear — absent on `cleared`; see `DECISION_SCREEN_REASONS`. */
  reason: v.optional(v.picklist(DECISION_SCREEN_REASONS)),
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
