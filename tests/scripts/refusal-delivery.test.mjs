import { describe, expect, it } from "vite-plus/test";
import { exitPolicy } from "../../packages/eval/scripts/eval-cli.mjs";
import { refusalDeliveryGate } from "../../packages/eval/scripts/refusal-delivery.mjs";

/**
 * The smoke's refusal dimension, as the gate takes it. The property these cases
 * protect: a green smoke run is one that DELIVERED a refusal, evidenced by the
 * persisted `refusal` event's trigger — and the evidence line the summary prints
 * and the verdict the exit policy takes come from that one derivation.
 *
 * The refusal-trigger values here are the domain pack's own, because the wiring
 * under test is exactly "the smoke composes the engine's verdict with the product's
 * vocabulary": a list that accepted every trigger would count the Content-free
 * decline as a refusal, and a run that shipped only declines would read green.
 */

/** A scored row that passed and delivered nothing: the trap on its grounded branch. */
const groundedRow = {
  questionId: "gs-v0-019",
  expectedBehavior: "refuse",
  passed: true,
  sourceTypeRecall: 1,
  citationAddressRecall: 1,
  citationValidity: 1,
  refused: false,
};

/** A scored row whose trace recorded the product's own refusal sentence. */
const refusedRow = {
  ...groundedRow,
  questionId: "gs-v0-020",
  refused: true,
  refusalTrigger: "generator_refusal",
};

/** A scored row whose trace recorded the decline that is not a refusal. */
const declinedRow = {
  ...groundedRow,
  questionId: "gs-v0-021",
  refused: true,
  refusalTrigger: "content_free_decline",
};

const runOf = (results) => ({
  runId: "run-44",
  passed: results.length,
  failed: 0,
  skipped: 0,
  budgetExceeded: false,
  results,
});

describe("refusalDeliveryGate", () => {
  it("reddens a run of green rows that delivered no refusal — the delivery is the dimension", () => {
    // Every question passed: the trap on its grounded branch, which says nothing
    // about the refusal path. The gate must not read that as refusal coverage.
    const gate = refusalDeliveryGate(runOf([groundedRow]));
    expect(gate.coverage.covered).toBe(false);
    expect(gate.missingCoverage).toEqual(["refusal coverage"]);
    expect(gate.lines).toEqual([
      "refusal delivery: none — no sampled delivery is recorded as a refusal (no refusal event was recorded)",
    ]);
    // The exact line CI shows: the dimension reddens a run with no failed, skipped,
    // or unmeasured question in it.
    expect(
      exitPolicy("eval:smoke", {
        runId: "run-44",
        questionCount: 1,
        result: runOf([groundedRow]),
        missingCoverage: gate.missingCoverage,
      }),
    ).toEqual({
      ok: false,
      message:
        "eval:smoke: FAILED — 0 failed, 0 skipped, refusal coverage missing. See eval_results for run run-44.",
    });
  });

  it("covers a run whose persisted trigger names a delivered refusal", () => {
    const gate = refusalDeliveryGate(runOf([groundedRow, refusedRow]));
    expect(gate.coverage.covered).toBe(true);
    expect(gate.missingCoverage).toEqual([]);
    expect(gate.lines).toEqual(["refusal delivery: gs-v0-020 (generator_refusal)"]);
    expect(
      exitPolicy("eval:smoke", {
        runId: "run-44",
        questionCount: 2,
        result: runOf([groundedRow, refusedRow]),
        missingCoverage: gate.missingCoverage,
      }),
    ).toEqual({ ok: true, message: "eval:smoke: PASSED" });
  });

  it("does not cover a run that shipped only the decline — same event kind, not a refusal", () => {
    // The trap in reading the event kind instead of the trigger: a decline records
    // a `refusal` event and replaces the draft with product copy, but the
    // vocabulary says it is not a refusal, so it cannot carry the dimension.
    const gate = refusalDeliveryGate(runOf([declinedRow]));
    expect(gate.coverage.covered).toBe(false);
    expect(gate.missingCoverage).toEqual(["refusal coverage"]);
    expect(gate.lines[0]).toContain("refusal triggers recorded: gs-v0-021 (content_free_decline)");
  });

  it("does not cover an unreadable trigger the caller's vocabulary does not name", () => {
    const gate = refusalDeliveryGate(
      runOf([{ ...refusedRow, refusalTrigger: "some-other-trigger" }]),
    );
    expect(gate.coverage.covered).toBe(false);
  });

  it("does not cover a skipped sample — nothing was delivered to read", () => {
    const gate = refusalDeliveryGate(
      runOf([{ questionId: "gs-v0-020", skipped: true, notes: ["skipped: transport down"] }]),
    );
    expect(gate.coverage.covered).toBe(false);
    expect(gate.missingCoverage).toEqual(["refusal coverage"]);
  });
});
