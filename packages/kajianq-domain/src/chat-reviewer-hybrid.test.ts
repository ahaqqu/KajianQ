import { Effect } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  RunContext,
  type AssembledContext,
  type Chunk,
  type Decider,
  type DecisionResult,
  type DecisionSpec,
} from "@app/rag-core";
import type { CostRecord, TraceEvent } from "@app/contracts";
import { createKajianQReviewer, refusalTextFor, type KajianQReviewerDeps } from "./chat-reviewer";
import { ulamaDisclaimer } from "./chat-postprocess";
import type { KajianQFilters } from "./filters";
import { routedQuery } from "./test-utils/routed-query";

/**
 * Every delivered model-written draft except a pure refusal is reviewed before
 * it ships. This suite pins the stage's routing for the hybrid refusal — the
 * canonical insufficiency sentence riding an answer that cites — and the
 * ordinary draft: the paid reviewer decides both (the citation screen runs and
 * records its reading; the reviewer runs regardless of its outcome), a pass
 * delivers the draft through the Always rules, a fail or unreadable verdict
 * ships the reviewer refusal, and a run with no reviewer or a skipped one
 * refuses with the product's own copy. Each refused trace records exactly one
 * refusal event.
 */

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

const HYBRID = [
  "Allah Mahahidup dalam [QS. 2:255].",
  "Untuk bagian lain dari pertanyaan ini saya tidak menemukan dalil yang memadai.",
].join("\n\n");

const context = (chunks: readonly Chunk[] = CHUNKS): AssembledContext<KajianQFilters> => ({
  query: routedQuery("Apa itu Ayat Kursi?"),
  chunks,
  turns: [{ role: "user", content: chunks.map((chunk) => chunk.text).join("\n") }],
});

function countingReviewer(
  reply = '{"verdict": "pass"}',
  microUsd = 7,
): {
  provider: { generate: () => Effect.Effect<{ text: string; cost: CostRecord }, never> };
  calls: () => number;
} {
  let calls = 0;
  return {
    calls: () => calls,
    provider: {
      generate: () => {
        calls += 1;
        return Effect.succeed({ text: reply, cost: cost("stub-reviewer", microUsd) });
      },
    },
  };
}

function countingDecider(): { decider: Decider; calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    decider: {
      modelId: "stub-decider",
      decide: (_spec: DecisionSpec) => {
        calls += 1;
        const answers: DecisionResult["answers"] = { c0: { type: "noul", noul: 1 } };
        return Effect.succeed({ answers, cost: cost("stub-decider", 4) });
      },
    },
  };
}

async function review(
  deps: KajianQReviewerDeps,
  text: string = HYBRID,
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

describe("every delivered draft except a pure refusal is reviewed before it ships", () => {
  it("delivers a reviewer-passed hybrid through the Always rules and records generator_refusal after the review", async () => {
    const reviewer = countingReviewer();
    const decider = countingDecider();
    const { text, events } = await review({
      provider: reviewer.provider as never,
      decider: decider.decider,
    });

    expect(reviewer.calls()).toBe(1);
    expect(text.startsWith(HYBRID)).toBe(true);
    expect(text).toContain(ulamaDisclaimer("id"));
    // The citation screen runs and records its reading; the paid reviewer runs
    // regardless.
    expect(decider.calls()).toBe(1);
    expect(events.some((event) => event.kind === "decision")).toBe(true);
    // Exactly one refusal event, recorded after the review that cleared it and
    // before the rules that decorate the delivered draft.
    const refusals = refusalEvents(events);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.detail?.trigger).toBe("generator_refusal");
    const kinds = events.map((event) => event.kind);
    expect(kinds.indexOf("review")).toBeGreaterThanOrEqual(0);
    expect(kinds.indexOf("refusal")).toBeGreaterThan(kinds.indexOf("review"));
    expect(kinds.indexOf("product_rules")).toBeGreaterThan(kinds.indexOf("refusal"));
    expect(events.some((event) => event.kind === "llm_call")).toBe(true);
  });

  it("ships the reviewer refusal and records only reviewer_fail when the reviewer fails a hybrid", async () => {
    const reviewer = countingReviewer('{"verdict": "fail", "reason": "instructions"}');
    const { text, events } = await review({ provider: reviewer.provider as never });

    expect(reviewer.calls()).toBe(1);
    expect(text).toBe(refusalTextFor("id", "reviewer"));
    expect(text).not.toContain("Allah Mahahidup");
    expect(text).not.toContain(ulamaDisclaimer("id"));
    const refusals = refusalEvents(events);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.detail?.trigger).toBe("reviewer_fail");
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
    expect(events.some((event) => event.kind === "llm_call")).toBe(true);
  });

  it("fails a hybrid closed when the reviewer verdict is unreadable", async () => {
    const reviewer = countingReviewer("Rate limit exceeded. Please retry later.");
    const { text, events } = await review({ provider: reviewer.provider as never });

    expect(reviewer.calls()).toBe(1);
    expect(text).toBe(refusalTextFor("id", "reviewer"));
    const reviewEvent = events.find((event) => event.kind === "review");
    expect(reviewEvent?.kind === "review" ? reviewEvent.detail.verdictParseFailed : undefined).toBe(
      true,
    );
    const refusals = refusalEvents(events);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.detail?.trigger).toBe("reviewer_fail");
  });

  it("refuses an ordinary draft with the canonical product refusal when the reviewer is unwired", async () => {
    const { text, events } = await review({ provider: null }, "Allah Mahahidup dalam [QS. 2:255].");

    expect(text).toBe(refusalTextFor("id", "ungrounded"));
    const refusals = refusalEvents(events);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.detail?.trigger).toBe("reviewer_fail");
    expect(events.some((event) => event.kind === "review")).toBe(false);
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
  });

  it("fails an ordinary draft closed when the reviewer verdict is unreadable", async () => {
    const reviewer = countingReviewer("Rate limit exceeded. Please retry later.");
    const { text, events } = await review(
      { provider: reviewer.provider as never },
      "Allah Mahahidup dalam [QS. 2:255].",
    );

    expect(reviewer.calls()).toBe(1);
    expect(text).toBe(refusalTextFor("id", "reviewer"));
    const reviewEvent = events.find((event) => event.kind === "review");
    expect(reviewEvent?.kind === "review" ? reviewEvent.detail.verdictParseFailed : undefined).toBe(
      true,
    );
    const refusals = refusalEvents(events);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.detail?.trigger).toBe("reviewer_fail");
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
  });

  it.each([
    ["the reviewer provider is unwired", () => ({ provider: null })],
    [
      "the reviewer call is skipped",
      () => ({ provider: countingReviewer().provider as never, skipLlm: true }),
    ],
  ] as const)(
    "refuses a hybrid with the canonical product refusal when %s",
    async (_label, wired) => {
      const decider = countingDecider();
      const { text, events } = await review({ ...wired(), decider: decider.decider });

      expect(text).toBe(refusalTextFor("id", "ungrounded"));
      expect(decider.calls()).toBe(0);
      const refusals = refusalEvents(events);
      expect(refusals).toHaveLength(1);
      expect(refusals[0]?.detail?.trigger).toBe("reviewer_fail");
      expect(events.some((event) => event.kind === "review")).toBe(false);
      expect(events.some((event) => event.kind === "llm_call")).toBe(false);
      expect(events.some((event) => event.kind === "product_rules")).toBe(false);
    },
  );
});
