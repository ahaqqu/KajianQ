import { Effect } from "effect";
import { describe, expect, it } from "vite-plus/test";
import type { Provider } from "@app/rag-core";
import {
  KITAB_SUMMARY_SAMPLE_CHUNKS,
  kitabSectionSummarizer,
  kitabSectionSummaryPrompt,
} from "./kitab-llm";

/**
 * The kitab section summarizer is the one LLM call a kitab ingest makes per
 * parent, so its contract is what keeps the run's cost a sum of recorded calls:
 * the summary and the call's own cost leave together, and an empty summary is a
 * failure rather than a parent with nothing stored.
 */

const COST = {
  modelId: "test-summarizer",
  tokensIn: 120,
  tokensOut: 40,
  latencyMs: 5,
  costMicroUsd: 11,
};

function fakeProvider(text: string): Provider {
  return {
    modelId: "test-summarizer",
    generate: () => Effect.succeed({ text, cost: COST }),
    stream: () => Effect.die("not used"),
    embed: () => Effect.die("not used"),
  };
}

describe("kitab section summarizer", () => {
  it("returns the summary with the call's cost, so the report can sum every call", async () => {
    const summarize = kitabSectionSummarizer(fakeProvider("Bab ini membahas air."));
    const result = await summarize({
      sourceKey: "kitab/al-umm/v1/s0001",
      title: "Al-Umm — كتاب الطهارة",
      childTexts: ["نص أول", "نص ثان"],
    });
    expect(result.summary).toBe("Bab ini membahas air.");
    expect(result.cost).toBe(COST);
  });

  it("fails on an empty summary instead of storing a parent with nothing", async () => {
    const summarize = kitabSectionSummarizer(fakeProvider("   "));
    await expect(
      summarize({ sourceKey: "kitab/al-umm/v1/s0001", title: null, childTexts: ["نص"] }),
    ).rejects.toThrow(/empty section summary/u);
  });

  it("sends a bounded sample of the section, never the whole chapter", () => {
    const childTexts = Array.from(
      { length: KITAB_SUMMARY_SAMPLE_CHUNKS + 5 },
      (_, i) => `مقطع ${i}`,
    );
    const prompt = kitabSectionSummaryPrompt({
      sourceKey: "kitab/al-umm/v1/s0001",
      title: "Al-Umm — كتاب الطهارة",
      childTexts,
    });
    const user = prompt.turns.at(-1)?.content ?? "";
    expect(user).toContain(`مقطع ${KITAB_SUMMARY_SAMPLE_CHUNKS - 1}`);
    expect(user).not.toContain(`مقطع ${KITAB_SUMMARY_SAMPLE_CHUNKS}`);
    expect(user).toContain(`(${childTexts.length} passages total`);
  });
});
