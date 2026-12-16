import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import type { Answer } from "@app/rag-core";
import { runChatPipelinePromise, runStoreEffect, type ChatPipelineDeps } from "./chat-pipeline";
import type { RefusalTrigger } from "./chat-refusal";
import { DELIVERED_REFUSAL_TRIGGERS } from "./chat-refusal-delivery";
import { createMemoryRagStore } from "./test-utils/memory-rag-store";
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
  reviewerVerdict: "pass" | "fail";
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

const EVIDENCE = {
  textRaw: "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ",
  textAr: "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ",
  textId: "Allah, tidak ada tuhan selain Dia, Yang Mahahidup.",
  citation: { sourceType: "quran", surah: 2, ayah: 255 },
  metadata: { sourceType: "quran", citation: "QS. 2:255" },
  embeddingPrimary: [1, 0, 0],
  embeddingFallback: [1, 0, 0],
  ordinal: 0,
};

/** Seed the evidence each recorded draft is replayed against. */
async function seedEvidence(store: ReturnType<typeof createMemoryRagStore>): Promise<void> {
  const parentId = await runStoreEffect(
    store.insertDocParent({ sourceKey: "quran/2", title: "Al-Baqarah", metadata: {} }),
  );
  await runStoreEffect(store.insertDocChild({ parentId, ...EVIDENCE } as never));
}

/** Drive a recorded draft through the serving pipeline composition. */
async function replay(replayCase: ReplayCase): Promise<Answer> {
  const store = createMemoryRagStore();
  await seedEvidence(store);
  const {
    routerProvider,
    generatorProvider,
    reviewerProvider,
    reviewerDecider,
    rerankDecider,
    embedder,
  } = createStubChatProviders({
    answerText: replayCase.draft,
    reviewerVerdict: replayCase.reviewerVerdict,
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

  for (const replayCase of CASES) {
    it(`records ${replayCase.trigger} on the persisted refusal event`, async () => {
      const answer = await replay(replayCase);
      expect(answer.trace.events.filter((event) => event.kind === "refusal")).toHaveLength(1);
      const refusal = answer.trace.events.find((event) => event.kind === "refusal");
      expect(refusal?.kind === "refusal" ? refusal.detail?.trigger : undefined).toBe(
        replayCase.trigger,
      );
    });
  }
});
