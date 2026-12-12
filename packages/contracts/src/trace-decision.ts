import * as v from "valibot";
import { DECISION_ESCALATION_REASONS } from "./trace-primitives";

/**
 * The decision screen's detail record: what the screen concluded about a stage's
 * fast path, and the per-item verdicts it concluded it on. The `decision` event
 * envelope that carries this record is composed in `./trace-answer`, and `reason`
 * draws from `./trace-primitives`'s closed escalation vocabulary.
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
