/**
 * The refusal-delivery dimension: a run's sample must contain at least one
 * delivery the product recorded as a refusal, and the record is the persisted
 * `refusal` event's `trigger` — never the answer text. Prose can be refusal-shaped
 * while the delivery is a model draft, and one trigger in the vocabulary is a
 * decline that is not a refusal at all, so only the recorded trigger can carry
 * the claim this dimension makes.
 *
 * The dimension is a coverage guarantee, not a per-question expectation. A
 * question whose expected behaviour is a refusal is accepted on either branch and
 * therefore cannot carry it: a run that grounded every question still passed every
 * question, which is why the check is made over the run's deliveries instead. It
 * is carried by construction in one direction only, and that is the point — a
 * green run necessarily recorded a refusal delivery, so a broken refusal path
 * cannot leave the gate green. A sample that delivers no refusal fails the gate
 * rather than passing on the questions it did ask.
 *
 * The trigger vocabulary is the caller's: which values name a refusal is the
 * product's decision, so this module compares opaque strings.
 */

/** One sampled delivery's persisted refusal record. */
export type RefusalDelivery = {
  /** The sampled question the delivery belongs to. */
  questionId: string;
  /** The persisted `refusal` event's trigger, opaque to the engine. */
  trigger: string;
};

/** The run-level verdict of the refusal-delivery dimension. */
export type RefusalDeliveryCoverage = {
  /** True exactly when at least one sampled delivery is recorded as a refusal. */
  covered: boolean;
  /** The deliveries satisfying the dimension, in run order. */
  carriers: readonly RefusalDelivery[];
  /**
   * Every refusal trigger the sample recorded, satisfying or not, in run order:
   * the evidence a red verdict shows its reader instead of an absence.
   */
  recorded: readonly RefusalDelivery[];
};

/** A caller/fixture disagreement about the vocabulary: thrown, never skipped. */
export class RefusalCoverageError extends Error {
  override readonly name = "RefusalCoverageError";
}

/** The fields of a scored outcome the dimension reads. A skipped row never
 * delivered anything, so it cannot carry the dimension whatever it recorded. */
export type RefusalDeliveryOutcome = {
  questionId: string;
  refusalTrigger?: string | undefined;
  skipped?: boolean | undefined;
};

/**
 * Decide whether the run's sample delivered at least one refusal. The caller
 * supplies the trigger values that name one — the engine learns no product
 * vocabulary — and an empty list is a caller/contract disagreement rather than a
 * verdict: a caller that names no refusal cannot ever cover the dimension, so it
 * fails loudly here instead of reddening every run with an unreadable cause.
 */
export function refusalDeliveryCoverage(input: {
  outcomes: readonly RefusalDeliveryOutcome[];
  deliveredTriggers: readonly string[];
}): RefusalDeliveryCoverage {
  const { outcomes, deliveredTriggers } = input;
  if (deliveredTriggers.length === 0) {
    throw new RefusalCoverageError(
      "refusalDeliveryCoverage needs at least one trigger that names a delivered refusal (the caller owns the vocabulary)",
    );
  }
  const recorded: RefusalDelivery[] = [];
  for (const outcome of outcomes) {
    if (outcome.skipped === true) continue;
    const trigger = outcome.refusalTrigger;
    if (trigger === undefined) continue;
    recorded.push({ questionId: outcome.questionId, trigger });
  }
  const carriers = recorded.filter((delivery) => deliveredTriggers.includes(delivery.trigger));
  return { covered: carriers.length > 0, carriers, recorded };
}

/**
 * The dimension's evidence line, for the run summary beside the per-question
 * lines: the deliveries that carried it, or the triggers the sample recorded
 * instead. Printed whether it covered or not, so a green run shows what made it
 * green and a red one shows what was missing.
 */
export function formatRefusalDelivery(coverage: RefusalDeliveryCoverage): readonly string[] {
  const label = (delivery: RefusalDelivery): string =>
    `${delivery.questionId} (${delivery.trigger})`;
  if (coverage.covered) {
    return [`refusal delivery: ${coverage.carriers.map(label).join(", ")}`];
  }
  return [
    `refusal delivery: none — no sampled delivery is recorded as a refusal${
      coverage.recorded.length > 0
        ? ` (refusal triggers recorded: ${coverage.recorded.map(label).join(", ")})`
        : " (no readable refusal trigger was recorded)"
    }`,
  ];
}
