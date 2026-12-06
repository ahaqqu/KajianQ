/**
 * refusal-delivery.mjs — the smoke's refusal dimension, composed once: the
 * engine's coverage verdict over the run's persisted rows, the evidence line the
 * summary prints, and the exit-policy name that reddens the run when the sample
 * delivered no refusal.
 *
 * The dimension exists because a trap question's acceptance (a refusal OR a
 * grounded answer) cannot carry it: the same row is green on either branch, so a
 * run that grounded every question would still pass every question with the
 * refusal path never exercised. Reading the delivery instead — the persisted
 * `refusal` event's trigger, never the answer text — makes a green run one that
 * necessarily delivered a refusal, and a sample that delivered none red, even
 * though every question it asked passed.
 *
 * The trigger vocabulary is the domain pack's: it, not this script and not the
 * engine, decides which values name a delivered refusal.
 */
import * as evalpkg from "@app/eval";
import { DELIVERED_REFUSAL_TRIGGERS } from "@app/kajianq-domain";

/** The exit policy's name for the dimension; the caller owns the requirement and
 * the wording a red CI log shows. */
const REFUSAL_COVERAGE = "refusal coverage";

/**
 * The run's refusal-delivery verdict. `lines` is the evidence the summary prints
 * whether the dimension covered or not, and `missingCoverage` is what the exit
 * policy turns into the red line — one derivation, so a green summary line and a
 * red verdict cannot describe the same run.
 */
export function refusalDeliveryGate(result) {
  const coverage = evalpkg.refusalDeliveryCoverage({
    outcomes: result.results,
    deliveredTriggers: DELIVERED_REFUSAL_TRIGGERS,
  });
  return {
    coverage,
    lines: evalpkg.formatRefusalDelivery(coverage),
    missingCoverage: coverage.covered ? [] : [REFUSAL_COVERAGE],
  };
}
