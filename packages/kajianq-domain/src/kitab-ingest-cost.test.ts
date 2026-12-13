import { fc, test } from "@fast-check/vitest";
import { describe, expect, it } from "vite-plus/test";
import { estimateKitabPaidRun, type KitabPaidRunInput } from "./kitab-ingest-cost";

/**
 * The paid pass's arithmetic, checked by hand on a small case and by law on
 * generated ones.
 *
 * The point of the estimate is that a reader can redo it: prices are micro-USD
 * per million tokens, so a run's cost is `tokens / 1_000_000 × price`. The run
 * embeds the Arabic track alone — there is no translation line to price, because
 * no translation step exists (ADR-0073).
 */

const PRICES = { embedIn: 150_000, summaryIn: 150_000, summaryOut: 500_000 };

function input(overrides: Partial<KitabPaidRunInput> = {}): KitabPaidRunInput {
  return {
    citableChars: 10_000,
    parents: 2,
    charsPerToken: 2.5,
    summaryCharsPerParent: 500,
    charsPerParent: 2_500,
    prices: PRICES,
    ...overrides,
  };
}

describe("kitab paid-run estimate", () => {
  it("prices each step by hand for a small run", () => {
    const estimate = estimateKitabPaidRun(input());
    // 10,000 chars / 2.5 = 4,000 tokens.
    expect(estimate.embedInputTokens).toBe(4_000);
    // Embedding: 4,000 × $0.15/MTok = 600 micro-USD.
    expect(estimate.embeddingMicroUsd).toBe(600);
    // Summaries: 2 parents × 1,000 in tokens = 2,000 × $0.15 = 300;
    //            2 parents ×   200 out tokens =   400 × $0.50 = 200.
    expect(estimate.summaryInputTokens).toBe(2_000);
    expect(estimate.summaryOutputTokens).toBe(400);
    expect(estimate.summarizerMicroUsd).toBe(500);
    expect(estimate.totalMicroUsd).toBe(600 + 500);
    expect(estimate.totalUsd).toBeCloseTo(0.0011, 10);
  });

  it("has no translation line: a kitab is stored in its original language alone", () => {
    // The input shape carries no translation price, no second embedding track and
    // no translate token counts, so a translated run cannot be priced or run.
    const estimate = estimateKitabPaidRun(input());
    for (const key of [
      "translateInputTokens",
      "translateOutputTokens",
      "translationMicroUsd",
      "embeddedTracks",
    ]) {
      expect(key in estimate).toBe(false);
      expect(key in input()).toBe(false);
    }
  });

  it("charges no summarizer leg when the flag disables summaries", () => {
    const estimate = estimateKitabPaidRun(input({ parents: 0, summaryCharsPerParent: 0 }));
    expect(estimate.summaryInputTokens).toBe(0);
    expect(estimate.summaryOutputTokens).toBe(0);
    expect(estimate.summarizerMicroUsd).toBe(0);
    expect(estimate.totalMicroUsd).toBe(estimate.embeddingMicroUsd);
  });

  it("rounds a partial token up, because a partial token is still billed", () => {
    const estimate = estimateKitabPaidRun(
      input({ citableChars: 1, parents: 0, summaryCharsPerParent: 0, charsPerParent: 0 }),
    );
    expect(estimate.embedInputTokens).toBe(1);
  });

  it("charges nothing when there is nothing to send", () => {
    const estimate = estimateKitabPaidRun(
      input({ citableChars: 0, parents: 0, summaryCharsPerParent: 0, charsPerParent: 0 }),
    );
    expect(estimate.totalMicroUsd).toBe(0);
  });

  it("refuses a nonsense token budget instead of dividing by zero", () => {
    expect(() => estimateKitabPaidRun(input({ charsPerToken: 0 }))).toThrow(/charsPerToken/u);
    expect(() => estimateKitabPaidRun(input({ prices: { ...PRICES, embedIn: -1 } }))).toThrow(
      /cannot be negative/u,
    );
  });

  test.prop([fc.integer({ min: 0, max: 5_000_000 }), fc.integer({ min: 0, max: 5_000_000 })])(
    "cost never falls as the corpus grows, and the total is the sum of its steps",
    (small, large) => {
      const [a, b] = small <= large ? [small, large] : [large, small];
      const low = estimateKitabPaidRun(input({ citableChars: a }));
      const high = estimateKitabPaidRun(input({ citableChars: b }));
      expect(high.embeddingMicroUsd).toBeGreaterThanOrEqual(low.embeddingMicroUsd);
      expect(high.totalMicroUsd).toBe(high.embeddingMicroUsd + high.summarizerMicroUsd);
    },
  );
});
