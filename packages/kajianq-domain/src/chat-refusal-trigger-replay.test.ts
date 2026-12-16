import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import type { Answer } from "@app/rag-core";
import { runChatPipelinePromise, runStoreEffect, type ChatPipelineDeps } from "./chat-pipeline";
import type { RefusalTrigger } from "./chat-refusal";
import { DELIVERED_REFUSAL_TRIGGERS } from "./chat-refusal-delivery";
import { createMemoryRagStore } from "./test-utils/memory-rag-store";
import { seedAyah } from "./test-utils/quran-rows";
import { createStubChatProviders } from "./test-utils/stub-chat-providers";

/**
 * The refusal triggers the Golden Set cannot make a run exercise. The trigger is
 * deterministic given the draft (and the reviewer's answer for the paid-reviewer
 * path), so replaying a recorded draft through the chat pipeline makes each path
 * reachable on demand. The fixture records the inputs; the pipeline produces the
 * persisted `refusal` event this test reads.
 *
 * The seam pinned here is the one between the refusal decision and the trace
 * event: the decision itself is pinned where it lives, in its unit suite.
 */

const ROOT = new URL("../../../", import.meta.url);

type ReplayCase = {
  trigger: RefusalTrigger;
  question: string;
  draft: string;
  reviewerVerdict?: "pass" | "fail";
};

const FIXTURE = JSON.parse(
  readFileSync(
    new URL("packages/kajianq-domain/fixtures/refusal-trigger-replay.json", ROOT),
    "utf8",
  ),
) as {
  id: string;
  cases: ReplayCase[];
};

const CASES = FIXTURE.cases;

const AYAH = {
  surah: 2,
  ayah: 255,
  textAr: "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ",
  textId: "Allah, tidak ada tuhan selain Dia, Yang Mahahidup.",
};

/** Drive a recorded draft through the serving pipeline composition. */
async function replay(replayCase: ReplayCase): Promise<Answer> {
  const store = createMemoryRagStore();
  await seedAyah(store, { ...AYAH, vector: [1, 0, 0] });
  const {
    routerProvider,
    generatorProvider,
    reviewerProvider,
    reviewerDecider,
    rerankDecider,
    embedder,
  } = createStubChatProviders({
    answerText: replayCase.draft,
    ...(replayCase.reviewerVerdict !== undefined
      ? { reviewerVerdict: replayCase.reviewerVerdict }
      : {}),
  });
  const deps: ChatPipelineDeps = {
    routerProvider,
    generatorProvider,
    reviewerProvider,
    reviewerDecider,
    rerankDecider,
    embedder,
    store,
    bridge: runStoreEffect,
    language: "id",
    retrieval: {},
  };
  return runChatPipelinePromise(deps, { text: replayCase.question });
}

describe("refusal-trigger replay — the pipeline boundary", () => {
  it("carries one case per delivered trigger no Golden Set question can induce", () => {
    // The Golden Set's generator refusal is the one delivered trigger a run can
    // induce from a question. Every other delivered trigger needs its recorded
    // case, or per-trigger coverage silently narrows the release bar.
    const expected = DELIVERED_REFUSAL_TRIGGERS.filter(
      (trigger) => trigger !== "generator_refusal",
    ).sort();
    expect(CASES.map(({ trigger }) => trigger).sort()).toEqual(expected);
  });

  it("carries a recorded reviewer verdict only on the reviewer_fail case", () => {
    const withVerdict = CASES.filter(({ reviewerVerdict }) => reviewerVerdict !== undefined);
    expect(withVerdict.map(({ trigger }) => trigger)).toEqual(["reviewer_fail"]);
    expect(withVerdict[0]?.reviewerVerdict).toBe("fail");
  });

  for (const replayCase of CASES) {
    it(`records ${replayCase.trigger} on the persisted refusal event`, async () => {
      const answer = await replay(replayCase);
      const events = answer.trace.events;
      expect(events.filter((event) => event.kind === "refusal")).toHaveLength(1);
      const refusal = events.find((event) => event.kind === "refusal");
      expect(refusal?.kind === "refusal" ? refusal.detail?.trigger : undefined).toBe(
        replayCase.trigger,
      );
      const reviewerCalls = events.filter(
        (event) => event.kind === "llm_call" && event.stage === "reviewer",
      );
      const reviewerVerdicts = events.filter((event) => event.kind === "review");
      const reachesReviewer = replayCase.trigger === "reviewer_fail";
      expect(reviewerCalls).toHaveLength(reachesReviewer ? 1 : 0);
      expect(reviewerVerdicts).toHaveLength(reachesReviewer ? 1 : 0);
    });
  }
});
