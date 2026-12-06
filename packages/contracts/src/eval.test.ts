import { describe, expect, it } from "vite-plus/test";
import * as v from "valibot";
import { EvalResultOutcomeSchema, EvalRunReportSchema, GoldenQuestionSchema } from "./eval";

/**
 * The eval ledger's outcome contract (ADR-0007/ADR-0045): per-question
 * verdicts are persisted verbatim to `eval_results.outcome` and read back by
 * the report, so every field added here must be optional and must survive a
 * parse — an older row without it keeps reading, the new row keeps saying what
 * the gate actually measured.
 */

/** A row written before this contract version: the metrics' earlier names, no address metric. */
const PRE_CHANGE_OUTCOME = {
  questionId: "gs-v0-015",
  expectedBehavior: "answer" as const,
  passed: true,
  retrievalRecall: 1,
  citationValidity: 1,
  refused: false,
};

/** A row written under the current contract. */
const CURRENT_OUTCOME = {
  questionId: "gs-v0-015",
  expectedBehavior: "answer" as const,
  passed: true,
  sourceTypeRecall: 1,
  citationAddressRecall: 1,
  citationValidity: 1,
  refused: false,
};

describe("EvalResultOutcomeSchema", () => {
  it("parses a pre-change outcome (legacy metric names) — persisted rows stay readable", () => {
    const parsed = v.parse(EvalResultOutcomeSchema, PRE_CHANGE_OUTCOME);
    expect(parsed.expansion).toBeUndefined();
    // The legacy name is read into the current one; the row predates the address
    // measurement, so it carries no invented value for that dimension.
    expect(parsed.sourceTypeRecall).toBe(1);
    expect(parsed.citationAddressRecall).toBeUndefined();
  });

  it("parses the current outcome with both recall dimensions", () => {
    const parsed = v.parse(EvalResultOutcomeSchema, CURRENT_OUTCOME);
    expect(parsed.sourceTypeRecall).toBe(1);
    expect(parsed.citationAddressRecall).toBe(1);
  });

  it("rejects a row carrying neither the current nor the legacy source-type name", () => {
    const { sourceTypeRecall: _current, ...withoutRecall } = CURRENT_OUTCOME;
    expect(v.safeParse(EvalResultOutcomeSchema, withoutRecall).success).toBe(false);
  });

  it("parses and preserves the persisted refusal trigger", () => {
    const parsed = v.parse(EvalResultOutcomeSchema, {
      ...CURRENT_OUTCOME,
      refused: true,
      refusalTrigger: "trigger-a",
    });
    expect(parsed.refusalTrigger).toBe("trigger-a");
  });

  it("keeps a row without a refusal trigger readable — the delivery record is optional", () => {
    // An older row, or a delivery the trace recorded without a trigger, carries
    // none: "no record" must stay absent rather than become a default value a
    // reader could take for a delivered refusal.
    expect(v.parse(EvalResultOutcomeSchema, CURRENT_OUTCOME).refusalTrigger).toBeUndefined();
    expect(
      v.safeParse(EvalResultOutcomeSchema, { ...CURRENT_OUTCOME, refusalTrigger: "" }).success,
    ).toBe(false);
  });

  it("parses a pre-metric outcome without the quote-fidelity field", () => {
    const parsed = v.parse(EvalResultOutcomeSchema, PRE_CHANGE_OUTCOME);
    expect(parsed.quoteFidelity).toBeUndefined();
  });

  it("parses and preserves a quote-fidelity measurement", () => {
    const parsed = v.parse(EvalResultOutcomeSchema, { ...CURRENT_OUTCOME, quoteFidelity: 0.5 });
    expect(parsed.quoteFidelity).toBe(0.5);
  });

  it("rejects a quote fidelity outside 0..1", () => {
    expect(
      v.safeParse(EvalResultOutcomeSchema, { ...CURRENT_OUTCOME, quoteFidelity: 1.5 }).success,
    ).toBe(false);
    expect(
      v.safeParse(EvalResultOutcomeSchema, { ...CURRENT_OUTCOME, quoteFidelity: -0.1 }).success,
    ).toBe(false);
  });

  it("parses a pre-metric outcome without the descriptive answer-size fields", () => {
    const parsed = v.parse(EvalResultOutcomeSchema, PRE_CHANGE_OUTCOME);
    expect(parsed.answerChars).toBeUndefined();
    expect(parsed.citationCount).toBeUndefined();
  });

  it("parses and preserves the answer-size fields, including a measured zero", () => {
    const parsed = v.parse(EvalResultOutcomeSchema, {
      ...CURRENT_OUTCOME,
      answerChars: 0,
      citationCount: 0,
    });
    // Zero is a MEASURED answer (an empty answer carrying no citation), distinct
    // from an absent field on a row that never read an answer.
    expect(parsed.answerChars).toBe(0);
    expect(parsed.citationCount).toBe(0);
  });

  it("rejects a negative or fractional answer-size count", () => {
    expect(
      v.safeParse(EvalResultOutcomeSchema, { ...CURRENT_OUTCOME, answerChars: -1 }).success,
    ).toBe(false);
    expect(
      v.safeParse(EvalResultOutcomeSchema, { ...CURRENT_OUTCOME, answerChars: 1.5 }).success,
    ).toBe(false);
    expect(
      v.safeParse(EvalResultOutcomeSchema, { ...CURRENT_OUTCOME, citationCount: -1 }).success,
    ).toBe(false);
    expect(
      v.safeParse(EvalResultOutcomeSchema, { ...CURRENT_OUTCOME, citationCount: 2.5 }).success,
    ).toBe(false);
  });

  it("carries the scope expansion's contribution when the scoped path ran (#243 C1)", () => {
    const parsed = v.parse(EvalResultOutcomeSchema, {
      ...CURRENT_OUTCOME,
      expansion: { chunks: 7, fusedOnlySourceTypeRecall: 0 },
    });
    // The metric is untouched; the provenance sits beside it, so a report can
    // say "the expansion carried this pass" without re-reading the trace.
    expect(parsed.expansion).toEqual({ chunks: 7, fusedOnlySourceTypeRecall: 0 });
  });

  it("reads an expansion block written under the pre-rename field name", () => {
    const parsed = v.parse(EvalResultOutcomeSchema, {
      ...PRE_CHANGE_OUTCOME,
      expansion: { chunks: 7, fusedOnlyRetrievalRecall: 0 },
    });
    expect(parsed.expansion).toEqual({ chunks: 7, fusedOnlySourceTypeRecall: 0 });
  });

  it("carries the label lookup's contribution on a label-only question (B1)", () => {
    const lookup = {
      returned: 1,
      missing: 0,
      dropped: 0,
      truncated: false,
      carriedSourceTypes: ["source-b"],
    };
    const parsed = v.parse(EvalResultOutcomeSchema, {
      ...PRE_CHANGE_OUTCOME,
      expansion: { chunks: 0, fusedOnlySourceTypeRecall: 0, lookup },
    });
    // The reported recall is untouched; the lookup's own figures sit beside it, so
    // "the lookup carried this pass" is a persisted fact rather than a trace read.
    expect(parsed.expansion?.fusedOnlySourceTypeRecall).toBe(0);
    expect(parsed.expansion?.lookup).toEqual(lookup);
  });

  it("rejects an expansion block with an impossible count or recall", () => {
    expect(
      v.safeParse(EvalResultOutcomeSchema, {
        ...CURRENT_OUTCOME,
        expansion: { chunks: -1, fusedOnlySourceTypeRecall: 0 },
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(EvalResultOutcomeSchema, {
        ...CURRENT_OUTCOME,
        expansion: { chunks: 1, fusedOnlySourceTypeRecall: 1.5 },
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(EvalResultOutcomeSchema, {
        ...PRE_CHANGE_OUTCOME,
        expansion: {
          chunks: 0,
          fusedOnlySourceTypeRecall: 0,
          lookup: {
            returned: -1,
            missing: 0,
            dropped: 0,
            truncated: false,
            carriedSourceTypes: [],
          },
        },
      }).success,
    ).toBe(false);
  });

  it("round-trips the block through the persisted report payload", () => {
    const report = {
      runId: "r1",
      setId: "golden-set-v0",
      startedAt: 1,
      finishedAt: 2,
      questions: 1,
      passed: 1,
      failed: 0,
      skipped: 0,
      meanSourceTypeRecall: 1,
      meanCitationAddressRecall: 1,
      meanCitationValidity: 1,
      costMicroUsd: 0,
      budgetExceeded: false,
      results: [{ ...CURRENT_OUTCOME, expansion: { chunks: 7, fusedOnlySourceTypeRecall: 0 } }],
      costs: [],
    };
    const parsed = v.parse(EvalRunReportSchema, report);
    expect(parsed.results[0]?.expansion?.fusedOnlySourceTypeRecall).toBe(0);
    expect(parsed.meanSourceTypeRecall).toBe(1);
    expect(parsed.meanCitationAddressRecall).toBe(1);
  });

  it("round-trips a present quote-fidelity mean and its measured count", () => {
    const parsed = v.parse(EvalRunReportSchema, {
      runId: "r1",
      setId: "golden-set-v0",
      startedAt: 1,
      finishedAt: 2,
      questions: 1,
      passed: 1,
      failed: 0,
      skipped: 0,
      meanSourceTypeRecall: 1,
      meanCitationValidity: 1,
      meanQuoteFidelity: 0.5,
      quoteFidelityMeasured: 2,
      costMicroUsd: 0,
      budgetExceeded: false,
      results: [{ ...CURRENT_OUTCOME, quoteFidelity: 0.5 }],
      costs: [],
    });
    expect(parsed.meanQuoteFidelity).toBe(0.5);
    expect(parsed.quoteFidelityMeasured).toBe(2);
    expect(parsed.results[0]?.quoteFidelity).toBe(0.5);
  });

  it("reads a report whose quote-fidelity mean is null and carries no count", () => {
    const parsed = v.parse(EvalRunReportSchema, {
      runId: "r1",
      setId: "golden-set-v0",
      startedAt: 1,
      finishedAt: 2,
      questions: 1,
      passed: 1,
      failed: 0,
      skipped: 0,
      meanSourceTypeRecall: 1,
      meanCitationValidity: 1,
      meanQuoteFidelity: null,
      costMicroUsd: 0,
      budgetExceeded: false,
      results: [CURRENT_OUTCOME],
      costs: [],
    });
    // `null` is a measured "nothing to average", distinct from a pre-metric report
    // where both fields are absent.
    expect(parsed.meanQuoteFidelity).toBeNull();
    expect(parsed.quoteFidelityMeasured).toBeUndefined();
  });

  it("round-trips the descriptive answer-size and citation figures", () => {
    const parsed = v.parse(EvalRunReportSchema, {
      runId: "r1",
      setId: "golden-set-v0",
      startedAt: 1,
      finishedAt: 2,
      questions: 2,
      passed: 2,
      failed: 0,
      skipped: 0,
      meanSourceTypeRecall: 1,
      meanCitationValidity: 1,
      meanAnswerChars: 12.5,
      maxAnswerChars: 20,
      meanCitationsPerAnswer: 1.5,
      maxCitationsPerAnswer: 3,
      costMicroUsd: 0,
      budgetExceeded: false,
      results: [CURRENT_OUTCOME, { ...CURRENT_OUTCOME, questionId: "gs-v0-016" }],
      costs: [],
    });
    expect(parsed.meanAnswerChars).toBe(12.5);
    expect(parsed.maxAnswerChars).toBe(20);
    expect(parsed.meanCitationsPerAnswer).toBe(1.5);
    expect(parsed.maxCitationsPerAnswer).toBe(3);
  });

  it("reads a pre-metric report without the descriptive answer-size figures", () => {
    const parsed = v.parse(EvalRunReportSchema, {
      runId: "r1",
      setId: "golden-set-v0",
      startedAt: 1,
      finishedAt: 2,
      questions: 1,
      passed: 1,
      failed: 0,
      skipped: 0,
      meanSourceTypeRecall: 1,
      meanCitationValidity: 1,
      costMicroUsd: 0,
      budgetExceeded: false,
      results: [CURRENT_OUTCOME],
      costs: [],
    });
    // Absent is "never measured", not a measured zero: a pre-metric ledger row
    // must not read as a run of empty answers.
    expect(parsed.meanAnswerChars).toBeUndefined();
    expect(parsed.maxAnswerChars).toBeUndefined();
    expect(parsed.meanCitationsPerAnswer).toBeUndefined();
    expect(parsed.maxCitationsPerAnswer).toBeUndefined();
  });

  it("accepts null answer-size means for a run that scored no answer", () => {
    const parsed = v.parse(EvalRunReportSchema, {
      runId: "r1",
      setId: "golden-set-v0",
      startedAt: 1,
      finishedAt: 2,
      questions: 1,
      passed: 0,
      failed: 0,
      skipped: 1,
      meanSourceTypeRecall: null,
      meanCitationValidity: null,
      meanAnswerChars: null,
      maxAnswerChars: null,
      meanCitationsPerAnswer: null,
      maxCitationsPerAnswer: null,
      costMicroUsd: 0,
      budgetExceeded: false,
      results: [],
      costs: [],
    });
    expect(parsed.meanAnswerChars).toBeNull();
    expect(parsed.maxAnswerChars).toBeNull();
    expect(parsed.meanCitationsPerAnswer).toBeNull();
    expect(parsed.maxCitationsPerAnswer).toBeNull();
  });

  it("rejects a negative or fractional answer-size figure", () => {
    const base = {
      runId: "r1",
      setId: "golden-set-v0",
      startedAt: 1,
      finishedAt: 2,
      questions: 1,
      passed: 1,
      failed: 0,
      skipped: 0,
      meanSourceTypeRecall: 1,
      meanCitationValidity: 1,
      costMicroUsd: 0,
      budgetExceeded: false,
      results: [CURRENT_OUTCOME],
      costs: [],
    };
    expect(v.safeParse(EvalRunReportSchema, { ...base, meanAnswerChars: -1 }).success).toBe(false);
    expect(v.safeParse(EvalRunReportSchema, { ...base, maxAnswerChars: 1.5 }).success).toBe(false);
    expect(
      v.safeParse(EvalRunReportSchema, { ...base, meanCitationsPerAnswer: -0.5 }).success,
    ).toBe(false);
    expect(v.safeParse(EvalRunReportSchema, { ...base, maxCitationsPerAnswer: 2.5 }).success).toBe(
      false,
    );
  });

  it("reads a pre-change report, whose metric names and columns predate this contract", () => {
    const report = {
      runId: "r1",
      setId: "golden-set-v0",
      startedAt: 1,
      finishedAt: 2,
      questions: 1,
      passed: 1,
      failed: 0,
      skipped: 0,
      meanRetrievalRecall: 1,
      meanCitationValidity: 1,
      costMicroUsd: 0,
      budgetExceeded: false,
      results: [PRE_CHANGE_OUTCOME],
      costs: [],
    };
    const parsed = v.parse(EvalRunReportSchema, report);
    expect(parsed.meanSourceTypeRecall).toBe(1);
    expect(parsed.meanCitationAddressRecall).toBeUndefined();
    expect(parsed.results[0]?.citationAddressRecall).toBeUndefined();
  });
});

describe("GoldenQuestionSchema — the opt-in any-of requirement (D3)", () => {
  const question = {
    id: "gs-v0-008",
    question: "Apa keutamaan membaca?",
    language: "id",
    expectedSourceTypes: ["primary"],
    requiredCitations: ["HR. Bukhari no. 5026"],
    expectedBehavior: "answer" as const,
  };

  it("parses and preserves an alternative set on a single-requirement row", () => {
    const parsed = v.parse(GoldenQuestionSchema, {
      ...question,
      citationAlternatives: ["HR. Bukhari no. 5027", "HR. Bukhari no. 4937"],
    });
    expect(parsed.requiredCitations).toEqual(["HR. Bukhari no. 5026"]);
    expect(parsed.citationAlternatives).toEqual(["HR. Bukhari no. 5027", "HR. Bukhari no. 4937"]);
  });

  it("keeps a row without the field on the all-required default", () => {
    const parsed = v.parse(GoldenQuestionSchema, question);
    expect(parsed.citationAlternatives).toBeUndefined();
  });

  it("rejects an alternative set when the row has more than one requirement", () => {
    expect(
      v.safeParse(GoldenQuestionSchema, {
        ...question,
        requiredCitations: ["HR. Bukhari no. 5026", "HR. Bukhari no. 5027"],
        citationAlternatives: ["HR. Bukhari no. 4937"],
      }).success,
    ).toBe(false);
  });

  it("rejects an empty alternative set and one that repeats the requirement", () => {
    expect(
      v.safeParse(GoldenQuestionSchema, { ...question, citationAlternatives: [] }).success,
    ).toBe(false);
    expect(
      v.safeParse(GoldenQuestionSchema, {
        ...question,
        citationAlternatives: ["HR. Bukhari no. 5026"],
      }).success,
    ).toBe(false);
  });

  it("parses a structured exclusion set with its one-line reason", () => {
    const parsed = v.parse(GoldenQuestionSchema, {
      ...question,
      excludedCitations: ["HR. Bukhari no. 5028"],
      excludedNote: "HR. Bukhari no. 5028 is another report on the same subject.",
    });
    expect(parsed.excludedCitations).toEqual(["HR. Bukhari no. 5028"]);
    expect(parsed.excludedNote).toBe("HR. Bukhari no. 5028 is another report on the same subject.");
  });

  it("requires the exclusion reason beside the exclusion set, on one line", () => {
    expect(
      v.safeParse(GoldenQuestionSchema, {
        ...question,
        excludedCitations: ["HR. Bukhari no. 5028"],
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(GoldenQuestionSchema, {
        ...question,
        excludedNote: "HR. Bukhari no. 5028 is another report.",
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(GoldenQuestionSchema, {
        ...question,
        excludedCitations: ["HR. Bukhari no. 5028"],
        excludedNote: "HR. Bukhari no. 5028 is one report.\nHR. Bukhari no. 5029 is another.",
      }).success,
    ).toBe(false);
  });

  it("rejects an exclusion that is also required or opted in", () => {
    expect(
      v.safeParse(GoldenQuestionSchema, {
        ...question,
        excludedCitations: ["HR. Bukhari no. 5026"],
        excludedNote: "HR. Bukhari no. 5026 is the requirement.",
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(GoldenQuestionSchema, {
        ...question,
        citationAlternatives: ["HR. Bukhari no. 5027"],
        excludedCitations: ["HR. Bukhari no. 5027"],
        excludedNote: "HR. Bukhari no. 5027 is already accepted.",
      }).success,
    ).toBe(false);
  });
});

describe("the reported identity-satisfied block", () => {
  it("parses and preserves the block on an outcome", () => {
    const parsed = v.parse(EvalResultOutcomeSchema, {
      ...CURRENT_OUTCOME,
      identitySatisfied: { citationAddressRecall: 0.5, citationValidity: 1, passed: true },
    });
    expect(parsed.identitySatisfied).toEqual({
      citationAddressRecall: 0.5,
      citationValidity: 1,
      passed: true,
    });
  });

  it("rejects an impossible recall or a non-boolean verdict", () => {
    expect(
      v.safeParse(EvalResultOutcomeSchema, {
        ...CURRENT_OUTCOME,
        identitySatisfied: { citationAddressRecall: 1.5, citationValidity: 1, passed: true },
      }).success,
    ).toBe(false);
    expect(
      v.safeParse(EvalResultOutcomeSchema, {
        ...CURRENT_OUTCOME,
        identitySatisfied: { citationAddressRecall: 1, citationValidity: 1, passed: "yes" },
      }).success,
    ).toBe(false);
  });

  it("round-trips the reported run fields without touching the gate's passed count", () => {
    const parsed = v.parse(EvalRunReportSchema, {
      runId: "r1",
      setId: "golden-set-v0",
      startedAt: 1,
      finishedAt: 2,
      questions: 2,
      passed: 1,
      failed: 1,
      skipped: 0,
      meanSourceTypeRecall: 1,
      meanCitationAddressRecall: 0.5,
      meanCitationValidity: 0.75,
      identitySatisfiedPassed: 2,
      meanIdentitySatisfiedCitationAddressRecall: 1,
      costMicroUsd: 0,
      budgetExceeded: false,
      results: [
        {
          ...CURRENT_OUTCOME,
          identitySatisfied: { citationAddressRecall: 1, citationValidity: 1, passed: true },
        },
      ],
      costs: [],
    });
    expect(parsed.passed).toBe(1);
    expect(parsed.identitySatisfiedPassed).toBe(2);
    expect(parsed.meanIdentitySatisfiedCitationAddressRecall).toBe(1);
    expect(parsed.results[0]?.identitySatisfied?.passed).toBe(true);
  });

  it("rejects a negative identity-satisfied count and an out-of-range mean", () => {
    const base = {
      runId: "r1",
      setId: "golden-set-v0",
      startedAt: 1,
      finishedAt: 2,
      questions: 1,
      passed: 1,
      failed: 0,
      skipped: 0,
      meanSourceTypeRecall: 1,
      meanCitationValidity: 1,
      costMicroUsd: 0,
      budgetExceeded: false,
      results: [CURRENT_OUTCOME],
      costs: [],
    };
    expect(v.safeParse(EvalRunReportSchema, { ...base, identitySatisfiedPassed: -1 }).success).toBe(
      false,
    );
    expect(
      v.safeParse(EvalRunReportSchema, {
        ...base,
        meanIdentitySatisfiedCitationAddressRecall: 2,
      }).success,
    ).toBe(false);
  });
});
