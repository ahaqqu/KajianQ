import type { CostRecord } from "@app/contracts";
import type { PromptSpec, Provider } from "@app/rag-core";
import { Effect } from "effect";

/**
 * The LLM-facing half of the kitab ingestion wiring: the parent section summary.
 * Kept apart from the pure parsing and chunking modules so the seam stays
 * testable without a provider.
 *
 * The summary is stored on the parent's metadata and is not part of the context
 * an answer is assembled from, so it describes a section's theme rather than
 * restating its evidence. The call carries the transcription's own Arabic and
 * never a reader's question — corpus text only, so the config's ingest role
 * applies.
 */

export type KitabSummarizerProvider = Provider;

export type KitabSummaryInput = {
  sourceKey: string;
  title: string | null;
  childTexts: readonly string[];
};

/** How many of a section's chunks the summary call reads. */
export const KITAB_SUMMARY_SAMPLE_CHUNKS = 8;

/** The summarizer prompt, exported so a test stub can key on it. */
export function kitabSectionSummaryPrompt(input: KitabSummaryInput): PromptSpec {
  const sample = input.childTexts.slice(0, KITAB_SUMMARY_SAMPLE_CHUNKS).join("\n\n---\n\n");
  return {
    turns: [
      {
        role: "system",
        content:
          "You summarize one chapter of a classical Arabic fiqh work in Indonesian. " +
          "Write 1-3 sentences describing the chapter's theme. Output only the summary.",
      },
      {
        role: "user",
        content: `Chapter: ${input.title ?? input.sourceKey}\nSource: ${input.sourceKey}\n\nExcerpt (${input.childTexts.length} passages total, first ${Math.min(input.childTexts.length, KITAB_SUMMARY_SAMPLE_CHUNKS)} shown):\n${sample}`,
      },
    ],
  };
}

/**
 * The parent summarizer `runIngestion` calls once per section: the summary to
 * store, with the call's cost, so the report's total is the sum of every call.
 */
export function kitabSectionSummarizer(
  provider: KitabSummarizerProvider,
): (input: KitabSummaryInput) => Promise<{ summary: string; cost: CostRecord }> {
  return async (input) => {
    const result = await Effect.runPromise(provider.generate(kitabSectionSummaryPrompt(input)));
    const summary = result.text.trim();
    if (summary.length === 0) {
      throw new Error(`kitab ingestion: empty section summary for ${input.sourceKey}`);
    }
    return { summary, cost: result.cost };
  };
}
