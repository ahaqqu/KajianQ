import { fc, test } from "@fast-check/vitest";
import { describe, expect, it } from "vite-plus/test";
import { estimateKitabPaidRun, type KitabPaidRunInput } from "./kitab-ingest-cost";

/**
 * The paid pass's arithmetic, checked by hand on a small case and by law on
 * generated ones.
 *
 * The point of the estimate is that a reader can redo it: prices are micro-USD
 * per million tokens, so a run's cost is `tokens / 1_000_000 × price`.
 */

const PRICES = {
  embedIn: 150_000,
  translateIn: 150_000,
  translateOut: 500_000,
  summaryIn: 150_000,
  summaryOut: 500_000,
};

function input(overrides: Partial<KitabPaidRunInput> = {}): KitabPaidRunInput {
  return {
    citableChars: 10_000,
    chunks: 8,
    embeddedTracks: 1,
    parents: 2,
    charsPerToken: 2.5,
    outputToInputTokens: 1.2,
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
    // Translation out: 4,000 × 1.2 = 4,800 tokens; 4,800 × $0.50/MTok = 2,400.
    expect(estimate.translateOutputTokens).toBe(4_800);
    expect(estimate.translationMicroUsd).toBe(600 + 2_400);
    // Summaries: 2 parents × 1,000 in tokens = 2,000 × $0.15 = 300;
    //            2 parents ×   200 out tokens =   400 × $0.50 = 200.
    expect(estimate.summaryInputTokens).toBe(2_000);
    expect(estimate.summaryOutputTokens).toBe(400);
    expect(estimate.summarizerMicroUsd).toBe(500);
    expect(estimate.totalMicroUsd).toBe(600 + 3_000 + 500);
    expect(estimate.totalUsd).toBeCloseTo(0.0041, 10);
  });

  it("prices the second embedding track when a translation is attached", () => {
    const arabicOnly = estimateKitabPaidRun(input());
    const translated = estimateKitabPaidRun(input({ embeddedTracks: 2 }));
    expect(translated.embedInputTokens).toBe(arabicOnly.embedInputTokens * 2);
    expect(translated.embeddingMicroUsd).toBe(arabicOnly.embeddingMicroUsd * 2);
    // Translation is per passage, not per track: it does not double.
    expect(translated.translateInputTokens).toBe(arabicOnly.translateInputTokens);
  });

  it("rounds a partial token up, because a partial token is still billed", () => {
    const estimate = estimateKitabPaidRun(
      input({ citableChars: 1, parents: 0, summaryCharsPerParent: 0, charsPerParent: 0 }),
    );
    expect(estimate.embedInputTokens).toBe(1);
  });

  it("charges nothing when there is nothing to send", () => {
    const estimate = estimateKitabPaidRun(
      input({
        citableChars: 0,
        chunks: 0,
        parents: 0,
        summaryCharsPerParent: 0,
        charsPerParent: 0,
      }),
    );
    expect(estimate.totalMicroUsd).toBe(0);
  });

  it("refuses a nonsense token budget instead of dividing by zero", () => {
    expect(() => estimateKitabPaidRun(input({ charsPerToken: 0 }))).toThrow(/charsPerToken/u);
    expect(() => estimateKitabPaidRun(input({ prices: { ...PRICES, embedIn: -1 } }))).toThrow(
      /cannot be negative/u,
    );
    expect(() => estimateKitabPaidRun(input({ embeddedTracks: 0 }))).toThrow(/embeddedTracks/u);
  });

  test.prop([fc.integer({ min: 0, max: 5_000_000 }), fc.integer({ min: 0, max: 5_000_000 })])(
    "cost never falls as the corpus grows, and the total is the sum of its steps",
    (small, large) => {
      const [a, b] = small <= large ? [small, large] : [large, small];
      const low = estimateKitabPaidRun(input({ citableChars: a }));
      const high = estimateKitabPaidRun(input({ citableChars: b }));
      expect(high.embeddingMicroUsd).toBeGreaterThanOrEqual(low.embeddingMicroUsd);
      expect(high.translationMicroUsd).toBeGreaterThanOrEqual(low.translationMicroUsd);
      expect(high.totalMicroUsd).toBe(
        high.embeddingMicroUsd + high.translationMicroUsd + high.summarizerMicroUsd,
      );
    },
  );
});
