import { describe, expect, it } from "vite-plus/test";
import type { GoldenQuestion, GoldenSet } from "@app/contracts";
import { Budget } from "./budget";
import {
  runGoldenSet,
  type AnswerTraceSource,
  type ChatTransport,
  type HarnessDeps,
  type RunLedger,
} from "./harness";
import type { CitationFrameLike, TraceEventLike } from "./harness-types";
import {
  formatRefusalDelivery,
  RefusalCoverageError,
  refusalDeliveryCoverage,
  type RefusalDeliveryOutcome,
} from "./refusal-coverage";
import { recordedRefusalTrigger } from "./scorers";

/**
 * The refusal-delivery dimension. The property these tests protect: the sample's
 * refusal coverage is carried by a DELIVERED refusal read from the persisted
 * `refusal` event's trigger, never by a question's pass and never by the answer
 * text.
 *
 * The adversarial cases, named before they are written:
 * - the trap question that passed on the grounded branch — a green row with no
 *   refusal delivery anywhere in the run must NOT read as covered;
 * - refusal-shaped prose whose trace recorded no `refusal` event — the text arm of
 *   the refusal detector is not the delivery record;
 * - a `refusal` event with no trigger — unreadable, so not covered;
 * - a trigger the caller does not name as a refusal (the vocabulary includes a
 *   decline that is not a refusal) — not covered;
 * - a skipped row — it delivered nothing, so it can carry nothing;
 * - an empty vocabulary — a caller/contract disagreement, thrown, never a silently
 *   uncovered (or silently covered) run.
 */

/** The caller's refusal vocabulary, opaque to the engine as in production. */
const DELIVERED = ["delivered-one", "delivered-two"] as const;

const outcomeOf = (
  fields: RefusalDeliveryOutcome & {
    /** Not part of the dimension's input: a case that passes it proves the check
     * does not read the flag instead of the recorded trigger. */
    refused?: boolean;
  },
): RefusalDeliveryOutcome & { refused?: boolean } => ({ ...fields });

describe("refusalDeliveryCoverage", () => {
  it("covers a run whose sample recorded a delivered refusal trigger", () => {
    const coverage = refusalDeliveryCoverage({
      outcomes: [
        outcomeOf({ questionId: "q-answer", refused: false }),
        outcomeOf({ questionId: "q-trap", refused: true, refusalTrigger: "delivered-one" }),
      ],
      deliveredTriggers: [...DELIVERED],
    });
    expect(coverage.covered).toBe(true);
    expect(coverage.carriers).toEqual([{ questionId: "q-trap", trigger: "delivered-one" }]);
    expect(coverage.recorded).toEqual([{ questionId: "q-trap", trigger: "delivered-one" }]);
  });

  it("does not cover a trap that passed on the grounded branch", () => {
    // The trap's own verdict is green — accepted on a verified citation — and that
    // says nothing about the refusal path, so the dimension stays uncovered.
    const coverage = refusalDeliveryCoverage({
      outcomes: [outcomeOf({ questionId: "q-trap", refused: false })],
      deliveredTriggers: [...DELIVERED],
    });
    expect(coverage.covered).toBe(false);
    expect(coverage.carriers).toEqual([]);
    expect(coverage.recorded).toEqual([]);
  });

  it("does not read the answer text's refusal as the delivery record", () => {
    // `refused` is true here through the refusal-marker fallback: prose can be
    // refusal-shaped without the product having delivered its own refusal.
    const coverage = refusalDeliveryCoverage({
      outcomes: [outcomeOf({ questionId: "q-trap", refused: true })],
      deliveredTriggers: [...DELIVERED],
    });
    expect(coverage.covered).toBe(false);
  });

  it("does not read a trigger outside the caller's refusal vocabulary as a delivery", () => {
    // One trigger in the product's vocabulary records a decline that is not a
    // refusal; the caller names which values count, so this one cannot cover.
    const coverage = refusalDeliveryCoverage({
      outcomes: [outcomeOf({ questionId: "q-declined", refusalTrigger: "declined-not-refused" })],
      deliveredTriggers: [...DELIVERED],
    });
    expect(coverage.covered).toBe(false);
    // The red verdict still shows what the sample recorded instead of an absence.
    expect(coverage.recorded).toEqual([
      { questionId: "q-declined", trigger: "declined-not-refused" },
    ]);
  });

  it("cannot be carried by a skipped row, which delivered nothing", () => {
    const coverage = refusalDeliveryCoverage({
      outcomes: [
        outcomeOf({ questionId: "q-skipped", skipped: true, refusalTrigger: "delivered-one" }),
      ],
      deliveredTriggers: [...DELIVERED],
    });
    expect(coverage.covered).toBe(false);
  });

  it("refuses an empty vocabulary instead of deciding a dimension it cannot name", () => {
    expect(() =>
      refusalDeliveryCoverage({
        outcomes: [outcomeOf({ questionId: "q-trap", refusalTrigger: "delivered-one" })],
        deliveredTriggers: [],
      }),
    ).toThrow(RefusalCoverageError);
    expect(() =>
      refusalDeliveryCoverage({
        outcomes: [],
        deliveredTriggers: [],
      }),
    ).toThrow(/at least one trigger that names a delivered refusal/);
  });
});

describe("recordedRefusalTrigger", () => {
  it("reads the trigger of the trace's refusal event", () => {
    const events: TraceEventLike[] = [
      { kind: "retrieval", stage: "retriever", detail: { chunks: [] } },
      { kind: "refusal", stage: "generator", detail: { trigger: "delivered-one" } },
    ];
    expect(recordedRefusalTrigger(events)).toBe("delivered-one");
  });

  it("throws on a second refusal event instead of choosing one", () => {
    // An answer records at most one `refusal` event; a trace carrying two is a
    // contract violation, and the helper must not resolve an order the pipeline
    // never produces.
    expect(() =>
      recordedRefusalTrigger([
        { kind: "refusal", stage: "reviewer", detail: { trigger: "delivered-one" } },
        { kind: "refusal", stage: "generator", detail: { trigger: "delivered-two" } },
      ]),
    ).toThrow(/at most one refusal event/);
  });

  it("has no trigger when the trace records no refusal event", () => {
    expect(recordedRefusalTrigger([{ kind: "review", stage: "reviewer" }])).toBeUndefined();
    expect(recordedRefusalTrigger([])).toBeUndefined();
  });

  it("has no trigger for a refusal event that carries none, or a blank one", () => {
    // Fail-closed: an unreadable record is no record, never a default value.
    expect(recordedRefusalTrigger([{ kind: "refusal", stage: "generator" }])).toBeUndefined();
    expect(
      recordedRefusalTrigger([{ kind: "refusal", stage: "generator", detail: { trigger: "  " } }]),
    ).toBeUndefined();
  });
});

describe("formatRefusalDelivery", () => {
  it("names the delivery that carried the dimension", () => {
    expect(
      formatRefusalDelivery({
        covered: true,
        carriers: [{ questionId: "q-trap", trigger: "delivered-one" }],
        recorded: [{ questionId: "q-trap", trigger: "delivered-one" }],
      }),
    ).toEqual(["refusal delivery: q-trap (delivered-one)"]);
  });

  it("names the triggers the sample recorded when nothing was a refusal", () => {
    expect(
      formatRefusalDelivery({
        covered: false,
        carriers: [],
        recorded: [{ questionId: "q-declined", trigger: "declined-not-refused" }],
      }),
    ).toEqual([
      "refusal delivery: none — no sampled delivery is recorded as a refusal (refusal triggers recorded: q-declined (declined-not-refused))",
    ]);
  });

  it("says no readable trigger was recorded when no refusal event carried one", () => {
    expect(formatRefusalDelivery({ covered: false, carriers: [], recorded: [] })).toEqual([
      "refusal delivery: none — no sampled delivery is recorded as a refusal (no readable refusal trigger was recorded)",
    ]);
  });
});

/**
 * The wiring pin: the trigger the dimension reads must come from the trace the
 * pipeline persisted through the harness, not from the answer text. A scorer that
 * dropped the field would leave every run uncovered; a scorer that fell back to
 * the prose would cover a run whose trace recorded no refusal at all.
 */
const TRAP: GoldenQuestion = {
  id: "q-trap",
  question: "A trap question",
  language: "id",
  expectedSourceTypes: [],
  requiredCitations: [],
  expectedBehavior: "refuse",
  tags: [],
};

const ANSWERABLE: GoldenQuestion = {
  id: "q-answer",
  question: "An answerable question",
  language: "id",
  expectedSourceTypes: [],
  requiredCitations: [],
  expectedBehavior: "answer",
  tags: [],
};

/** The canonical refusal sentence, as an engine-side literal: the eval package
 * never imports the product's code. */
const REFUSAL_TEXT = "Mohon maaf, kami tidak menemukan dalil yang memadai untuk pertanyaan ini.";

type Answer = {
  text: string;
  citations?: CitationFrameLike | null;
  events?: TraceEventLike[];
};

const setOf = (questions: GoldenQuestion[]): GoldenSet => ({
  id: "refusal-coverage",
  status: "v0-draft",
  questions,
});

function makeHarness(script: Record<string, Answer>) {
  const saved: {
    questionId: string;
    outcome: { refused: boolean; refusalTrigger?: string | undefined };
  }[] = [];
  const transport: ChatTransport = {
    async ask(question) {
      const answer = script[question.id];
      if (answer === undefined) throw new Error(`no scripted answer for ${question.id}`);
      return {
        text: answer.text,
        messageId: `m-${question.id}`,
        traceId: `t-${question.id}`,
        citations: answer.citations ?? null,
      };
    },
  };
  const traces: AnswerTraceSource = {
    async eventsByMessage(messageId) {
      const answer = script[messageId.replace(/^m-/, "")];
      if (answer === undefined) return null;
      return [
        { kind: "retrieval", stage: "retriever", detail: { chunks: [] } },
        ...(answer.events ?? []),
      ];
    },
  };
  const ledger: RunLedger = {
    async createRun() {
      return "run-1";
    },
    async refreshRun() {},
    async saveResult(_runId, questionId, outcome) {
      saved.push({ questionId, outcome });
      return questionId;
    },
  };
  const deps: HarnessDeps = {
    transport,
    traces,
    ledger,
    sourceTypeOf: () => undefined,
    citationOf: () => undefined,
    refusalMarkers: [REFUSAL_TEXT],
    budget: new Budget(undefined),
    label: "refusal-coverage-test",
  };
  return { deps, saved };
}

describe("the harness's refusal delivery record", () => {
  it("covers a run whose persisted trace records the refusal trigger", async () => {
    const { deps, saved } = makeHarness({
      [TRAP.id]: {
        text: REFUSAL_TEXT,
        events: [{ kind: "refusal", stage: "generator", detail: { trigger: "delivered-one" } }],
      },
    });
    const result = await runGoldenSet(setOf([TRAP]), deps);
    expect(result.results[0]?.refusalTrigger).toBe("delivered-one");
    expect(result.results[0]?.passed).toBe(true);
    // The ledger's copy is the persisted row the dimension reads after a real
    // run: the in-memory result alone would not prove the field was saved.
    expect(saved).toHaveLength(1);
    expect(saved[0]?.questionId).toBe(TRAP.id);
    expect(saved[0]?.outcome.refusalTrigger).toBe("delivered-one");
    const coverage = refusalDeliveryCoverage({
      outcomes: result.results,
      deliveredTriggers: [...DELIVERED],
    });
    expect(coverage.covered).toBe(true);
  });

  it("stays uncovered when the refusal text shipped with no refusal event persisted", async () => {
    // The text is the canonical refusal and `refused` is true through the marker
    // fallback, but the trace records no delivery: the dimension must not cover.
    const { deps } = makeHarness({
      [TRAP.id]: {
        text: REFUSAL_TEXT,
        events: [{ kind: "review", stage: "reviewer", detail: { verdict: "{}", grounded: [] } }],
      },
    });
    const result = await runGoldenSet(setOf([TRAP]), deps);
    expect(result.results[0]?.refused).toBe(true);
    expect(result.results[0]?.refusalTrigger).toBeUndefined();
    expect(
      refusalDeliveryCoverage({ outcomes: result.results, deliveredTriggers: [...DELIVERED] })
        .covered,
    ).toBe(false);
  });

  it("stays uncovered for a refusal event the trace recorded without a readable trigger", async () => {
    // The event exists but carries no readable trigger, so the red names that
    // state rather than claiming the trace recorded no event.
    const { deps } = makeHarness({
      [TRAP.id]: {
        text: REFUSAL_TEXT,
        events: [{ kind: "refusal", stage: "generator" }],
      },
    });
    const result = await runGoldenSet(setOf([TRAP]), deps);
    expect(result.results[0]?.refused).toBe(true);
    expect(result.results[0]?.refusalTrigger).toBeUndefined();
    const coverage = refusalDeliveryCoverage({
      outcomes: result.results,
      deliveredTriggers: [...DELIVERED],
    });
    expect(coverage.covered).toBe(false);
    expect(coverage.recorded).toEqual([]);
    expect(formatRefusalDelivery(coverage)).toEqual([
      "refusal delivery: none — no sampled delivery is recorded as a refusal (no readable refusal trigger was recorded)",
    ]);
  });

  it("reddens a question whose trace records two refusal events", async () => {
    // The helper throws on the contract violation, and the harness records the
    // question as skipped — a red row with the cause on it, never a silent pass.
    const { deps } = makeHarness({
      [TRAP.id]: {
        text: REFUSAL_TEXT,
        events: [
          { kind: "refusal", stage: "reviewer", detail: { trigger: "delivered-one" } },
          { kind: "refusal", stage: "generator", detail: { trigger: "delivered-two" } },
        ],
      },
    });
    const result = await runGoldenSet(setOf([TRAP]), deps);
    expect(result.results[0]?.skipped).toBe(true);
    expect(result.results[0]?.passed).toBe(false);
    expect(result.results[0]?.notes?.join(" ")).toContain("at most one refusal event");
  });

  it("leaves a grounded trap passing and the run uncovered — a green row is not coverage", async () => {
    // Both assertions are the point: the trap passes on its grounded branch (ADR-0046
    // is untouched), and the run still has no refusal delivery, so the dimension
    // reddens the gate that uses it.
    const { deps } = makeHarness({
      [TRAP.id]: {
        text: "Konteks menyebutkan QS. 55:1.",
        citations: { citations: [{ label: "QS. 55:1" }] },
      },
      [ANSWERABLE.id]: {
        text: "Jawaban dari konteks: QS. 55:1.",
        citations: { citations: [{ label: "QS. 55:1" }] },
      },
    });
    const result = await runGoldenSet(setOf([TRAP, ANSWERABLE]), deps);
    expect(result.passed).toBe(2);
    const trap = result.results.find((row) => row.questionId === TRAP.id);
    expect(trap?.passed).toBe(true);
    expect(trap?.refused).toBe(false);
    expect(trap?.refusalTrigger).toBeUndefined();
    const coverage = refusalDeliveryCoverage({
      outcomes: result.results,
      deliveredTriggers: [...DELIVERED],
    });
    expect(coverage.covered).toBe(false);
  });
});
