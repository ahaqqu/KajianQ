import { Effect } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { ProviderError, RunContext, type AssembledContext, type Chunk } from "@app/rag-core";
import type { CostRecord, TraceEvent } from "@app/contracts";
import {
  createKajianQReviewer,
  refusalTextFor,
  REVIEWER_MAX_OUTPUT_TOKENS,
  withReviewerFailureReport,
  type KajianQReviewerDeps,
  type ReviewerProvider,
} from "./chat-reviewer";
import type { KajianQFilters } from "./filters";
import { routedQuery } from "./test-utils/routed-query";

/**
 * The reviewer is the final gate of an interactive answer. A legitimate verdict
 * can be long: the completion cap sits above the largest reply the product has
 * observed, and a reply the provider cuts is refused rather than read as the
 * complete review. A call that fails must be the product's reviewer refusal
 * within one attempt instead of a stage failure that leaves the user with no
 * answer and no refusal.
 */

const CITATION_POSITIONS = 45;
/** A generator draft at the low end of the long-draft sizes the reviewer sees. */
const LONG_DRAFT_MIN_TOKENS = 2_795;
/** The largest legitimate reviewer reply measured against the cap. */
const LARGEST_LEGIT_REVIEWER_REPLY_TOKENS = 10_024;
const FILLER =
  "Dialah yang mengurus segala urusan, tidak mengantuk dan tidak tidur, dan kepada-Nya segala sesuatu bergantung.";
const FILLER_SECOND =
  "Dia mengetahui apa yang di hadapan mereka dan apa yang di belakang mereka, dan mereka tidak mengetahui sesuatu apa pun tentang ilmu-Nya melainkan apa yang Dia kehendaki.";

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
    (_, index) =>
      `Butir ${index + 1}: Allah Mahahidup dan qayyum, dalam [QS. 2:255]. ${FILLER} ${FILLER_SECOND}`,
  ).join("\n\n");
}

/** A reviewer reply whose reason is as large as the largest legitimate verdict. */
function largestLegitReply(): string {
  return JSON.stringify({
    verdict: "pass",
    reason: "Setiap klaim jawaban didukung oleh bukti yang dikutip. ".repeat(800),
  });
}

type ReviewSpec = Parameters<ReviewerProvider["generate"]>[0];

function capturingReviewer(
  reply = '{"verdict": "pass", "reason": "grounded"}',
  microUsd = 7,
  finishReason?: string,
): { provider: ReviewerProvider; specs: ReviewSpec[] } {
  const specs: ReviewSpec[] = [];
  return {
    specs,
    provider: {
      generate: (spec) => {
        specs.push(spec);
        return Effect.succeed({
          text: reply,
          cost: cost("stub-reviewer", microUsd),
          ...(finishReason !== undefined ? { finishReason } : {}),
        });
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
  it("caps the completion with headroom above the largest legitimate reply", () => {
    const reply = largestLegitReply();
    const replyTokens = Math.ceil(reply.length / 4);
    expect(replyTokens).toBeGreaterThanOrEqual(LARGEST_LEGIT_REVIEWER_REPLY_TOKENS);
    expect(REVIEWER_MAX_OUTPUT_TOKENS).toBeGreaterThan(replyTokens);
  });

  it("reviews a long draft, records a real-size verdict whole and delivers the answer it passes", async () => {
    const draft = longDraft();
    expect(Math.ceil(draft.length / 4)).toBeGreaterThanOrEqual(LONG_DRAFT_MIN_TOKENS);
    expect(draft.split("[QS. 2:255]")).toHaveLength(CITATION_POSITIONS + 1);
    const reply = largestLegitReply();
    const reviewer = capturingReviewer(reply, 7, "stop");

    const { text, events } = await review({ provider: reviewer.provider }, draft);

    expect(reviewer.specs).toHaveLength(1);
    expect(reviewer.specs[0]?.options?.max_tokens).toBe(REVIEWER_MAX_OUTPUT_TOKENS);
    expect(reviewer.specs[0]?.personalData).toBe(true);
    expect(reviewer.specs[0]?.turns.at(-1)?.content).toContain(draft);
    expect(text.startsWith(draft)).toBe(true);
    expect(refusalEvents(events)).toHaveLength(0);
    const reviewEvent = events.find((event) => event.kind === "review");
    expect(reviewEvent?.kind === "review" ? reviewEvent.detail.verdict : undefined).toBe(reply);
    expect(
      reviewEvent?.kind === "review" ? reviewEvent.detail.truncated : undefined,
    ).toBeUndefined();
    expect(reviewEvent?.kind === "review" ? reviewEvent.detail.grounded : undefined).toContain(
      "QS. 2:255",
    );
    expect(events.some((event) => event.kind === "product_rules")).toBe(true);
  });

  it("refuses a reply the provider cut at the cap instead of recording it as complete", async () => {
    const prefix = '{"verdict": "pass", "reason": "grounded in the evidence';
    const reviewer = capturingReviewer(prefix, 7, "length");

    const { text, events } = await review({ provider: reviewer.provider }, longDraft());

    expect(text).toBe(refusalTextFor("id", "reviewer"));
    expect(text).not.toContain("Allah Mahahidup");
    const refusals = refusalEvents(events);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.detail?.trigger).toBe("reviewer_fail");
    expect(refusals[0]?.reason).toContain("truncated");
    const reviewEvent = events.find((event) => event.kind === "review");
    expect(reviewEvent?.kind === "review" ? reviewEvent.detail.truncated : undefined).toBe(true);
    expect(reviewEvent?.kind === "review" ? reviewEvent.detail.verdict : undefined).toBe(prefix);
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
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
    expect(refusals[0]?.reason).toContain("all candidates failed");
    // A failed call produced no reply: no review event, so no verdict-parse
    // flag is invented for it, and none of the paid rules ran.
    expect(events.some((event) => event.kind === "review")).toBe(false);
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
    const failedAttempts = events.filter((event) => event.kind === "llm_call");
    expect(failedAttempts).toHaveLength(1);
    expect(failedAttempts[0]?.detail?.purpose).toBe("failed-attempt");
    expect(failedAttempts[0]?.cost?.costMicroUsd).toBe(9);
  });

  it("keeps the provider kind and a bounded message in the refusal reason", async () => {
    const provider: ReviewerProvider = {
      generate: () =>
        Effect.fail(
          new ProviderError({ kind: "bad_request", message: `HTTP 401: ${"x".repeat(400)}` }),
        ),
    };

    const { text, events } = await review({ provider }, "Jawaban dengan QS. 2:255.");

    expect(text).toBe(refusalTextFor("id", "reviewer"));
    const reason = refusalEvents(events)[0]?.reason ?? "";
    expect(reason).toContain("the review call failed (bad_request)");
    expect(reason).toContain("HTTP 401");
    expect(reason).not.toContain("x".repeat(400));
    expect(reason.length).toBeLessThan(400);
  });

  it("reports a failed reviewer call to the ops sink without masking the provider failure", async () => {
    const failures: unknown[] = [];
    const provider = withReviewerFailureReport(
      {
        generate: () =>
          Effect.fail(new ProviderError({ kind: "bad_request", message: "HTTP 401: bad key" })),
      },
      (failure) => failures.push(failure),
    );

    const { text, events } = await review({ provider }, "Jawaban dengan QS. 2:255.");

    expect(failures).toEqual([{ kind: "bad_request", message: "HTTP 401: bad key" }]);
    expect(text).toBe(refusalTextFor("id", "reviewer"));
    expect(refusalEvents(events)[0]?.reason).toContain("HTTP 401: bad key");

    const throwing = withReviewerFailureReport(
      { generate: () => Effect.fail(new ProviderError({ kind: "transport", message: "cut" })) },
      () => {
        throw new Error("logger down");
      },
    );
    const second = await review({ provider: throwing }, "Jawaban dengan QS. 2:255.");
    expect(second.text).toBe(refusalTextFor("id", "reviewer"));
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
