import { Effect } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { ProviderError, RunContext, type AssembledContext, type Chunk } from "@app/rag-core";
import type { CostRecord, TraceEvent } from "@app/contracts";
import {
  createKajianQReviewer,
  refusalTextFor,
  REVIEWER_MAX_OUTPUT_TOKENS,
  type KajianQReviewerDeps,
  type ReviewerProvider,
} from "./chat-reviewer";
import type { KajianQFilters } from "./filters";
import { routedQuery } from "./test-utils/routed-query";

/**
 * The reviewer is the final gate of an interactive answer. Its call must finish
 * inside the provider's request timeout on a long draft (the verdict completion
 * is capped), and a call that fails must be the product's reviewer refusal
 * within one attempt instead of a stage failure that leaves the user with no
 * answer and no refusal.
 */

const CITATION_POSITIONS = 45;
const FILLER =
  "Dialah yang mengurus segala urusan, tidak mengantuk dan tidak tidur, dan kepada-Nya segala sesuatu bergantung.";

const cost = (modelId: string, microUsd: number): CostRecord => ({
  modelId,
  tokensIn: 1,
  tokensOut: 1,
  latencyMs: 1,
  costMicroUsd: microUsd,
});

const CHUNKS: readonly Chunk[] = [
  { id: "c1", text: "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ", metadata: { citation: "QS. 2:255" } },
];

const context = (chunks: readonly Chunk[] = CHUNKS): AssembledContext<KajianQFilters> => ({
  query: routedQuery("Apa itu Ayat Kursi?"),
  chunks,
  turns: [{ role: "user", content: chunks.map((chunk) => chunk.text).join("\n") }],
});

/** A long draft: many citation positions across a full-length answer body. */
function longDraft(): string {
  return Array.from(
    { length: CITATION_POSITIONS },
    (_, index) => `Butir ${index + 1}: Allah Mahahidup dan qayyum, dalam [QS. 2:255]. ${FILLER}`,
  ).join("\n\n");
}

type ReviewSpec = Parameters<ReviewerProvider["generate"]>[0];

function capturingReviewer(
  reply = '{"verdict": "pass", "reason": "grounded"}',
  microUsd = 7,
): { provider: ReviewerProvider; specs: ReviewSpec[] } {
  const specs: ReviewSpec[] = [];
  return {
    specs,
    provider: {
      generate: (spec) => {
        specs.push(spec);
        return Effect.succeed({ text: reply, cost: cost("stub-reviewer", microUsd) });
      },
    },
  };
}

async function review(
  deps: KajianQReviewerDeps,
  text: string,
): Promise<{ text: string; events: TraceEvent[] }> {
  const events: TraceEvent[] = [];
  const reviewer = createKajianQReviewer(deps);
  const out = (await Effect.runPromise(
    Effect.provideService(reviewer.review({ text }, context()) as never, RunContext, {
      config: {},
      now: () => 1,
      record: (event: TraceEvent) => events.push(event),
    } as never) as never,
  )) as { text: string };
  return { text: out.text, events };
}

const refusalEvents = (events: readonly TraceEvent[]) =>
  events.filter(
    (event): event is Extract<TraceEvent, { kind: "refusal" }> => event.kind === "refusal",
  );

describe("the reviewer call on a long draft", () => {
  it("pins a bounded completion cap", () => {
    expect(REVIEWER_MAX_OUTPUT_TOKENS).toBe(4096);
  });

  it("reviews the long draft under the cap and delivers the answer it passes", async () => {
    const draft = longDraft();
    expect(draft.split("[QS. 2:255]")).toHaveLength(CITATION_POSITIONS + 1);
    const reviewer = capturingReviewer();

    const { text, events } = await review({ provider: reviewer.provider }, draft);

    expect(reviewer.specs).toHaveLength(1);
    expect(reviewer.specs[0]?.options?.max_tokens).toBe(REVIEWER_MAX_OUTPUT_TOKENS);
    expect(reviewer.specs[0]?.personalData).toBe(true);
    expect(reviewer.specs[0]?.turns.at(-1)?.content).toContain(draft);
    expect(text.startsWith(draft)).toBe(true);
    expect(refusalEvents(events)).toHaveLength(0);
    const reviewEvent = events.find((event) => event.kind === "review");
    expect(reviewEvent?.kind === "review" ? reviewEvent.detail.grounded : undefined).toContain(
      "QS. 2:255",
    );
    expect(events.some((event) => event.kind === "product_rules")).toBe(true);
  });

  it("refuses the long draft with the reviewer copy when the call fails, and keeps its failed spend", async () => {
    const draft = longDraft();
    const provider: ReviewerProvider = {
      generate: () =>
        Effect.fail(
          new ProviderError({
            kind: "exhausted",
            message: "role reviewer: all candidates failed",
            attemptCosts: [cost("stub-reviewer", 9)],
          }),
        ),
    };

    const { text, events } = await review({ provider }, draft);

    expect(text).toBe(refusalTextFor("id", "reviewer"));
    expect(text).not.toContain("Allah Mahahidup");
    expect(text).not.toContain("QS. 2:255");
    const refusals = refusalEvents(events);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.detail?.trigger).toBe("reviewer_fail");
    expect(refusals[0]?.reason).toContain("the review call failed (exhausted)");
    // A failed call produced no reply: no review event, so no verdict-parse
    // flag is invented for it, and none of the paid rules ran.
    expect(events.some((event) => event.kind === "review")).toBe(false);
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
    const failedAttempts = events.filter((event) => event.kind === "llm_call");
    expect(failedAttempts).toHaveLength(1);
    expect(failedAttempts[0]?.detail?.purpose).toBe("failed-attempt");
    expect(failedAttempts[0]?.cost?.costMicroUsd).toBe(9);
  });
});

describe("the trace distinguishes an unreadable verdict from a failed call", () => {
  it("flags verdictParseFailed only when a reply was readable enough to fail parsing", async () => {
    const unreadable = capturingReviewer("not a verdict", 5);
    const unreadableRun = await review(
      { provider: unreadable.provider },
      "Jawaban dengan QS. 2:255.",
    );
    const unreadableReview = unreadableRun.events.find((event) => event.kind === "review");
    expect(
      unreadableReview?.kind === "review" ? unreadableReview.detail.verdictParseFailed : undefined,
    ).toBe(true);
    expect(refusalEvents(unreadableRun.events)[0]?.detail?.trigger).toBe("reviewer_fail");

    const failedProvider: ReviewerProvider = {
      generate: () =>
        Effect.fail(new ProviderError({ kind: "transport", message: "aborted after the timeout" })),
    };
    const failedRun = await review({ provider: failedProvider }, "Jawaban dengan QS. 2:255.");
    expect(failedRun.text).toBe(refusalTextFor("id", "reviewer"));
    expect(refusalEvents(failedRun.events)[0]?.detail?.trigger).toBe("reviewer_fail");
    expect(failedRun.events.some((event) => event.kind === "review")).toBe(false);
  });
});
