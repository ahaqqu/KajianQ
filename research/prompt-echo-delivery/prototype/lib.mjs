// Shared harness helpers for the prompt-echo delivery research.
//
// The code under test is PR #869 head 30b8c0c. It is read from a detached
// scratch checkout (never modified); PR_HEAD may point at any checkout of that
// commit. Nothing here is production code.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const PR_HEAD =
  process.env.PR_HEAD ?? "/home/ahaqqu/Projects/KajianQ/.research-scratch/pr-head";
const DOMAIN = `${PR_HEAD}/packages/kajianq-domain/src`;

export async function loadEffect() {
  const resolved = Bun.resolveSync("effect", `${PR_HEAD}/packages/kajianq-domain/src`);
  return import(pathToFileURL(resolved).href);
}

export async function loadInfra() {
  return import(pathToFileURL(`${PR_HEAD}/packages/infra/src/index.ts`).href);
}

export async function loadModules() {
  const chatPrompts = await import(pathToFileURL(`${DOMAIN}/chat-prompts.ts`).href);
  const promptEcho = await import(pathToFileURL(`${DOMAIN}/chat-prompt-echo.ts`).href);
  const refusal = await import(pathToFileURL(`${DOMAIN}/chat-refusal.ts`).href);
  const prompts = await import(pathToFileURL(`${DOMAIN}/chat-reviewer-prompt.ts`).href);
  const verdict = await import(pathToFileURL(`${DOMAIN}/chat-reviewer-verdict.ts`).href);
  const pipeline = await import(pathToFileURL(`${DOMAIN}/chat-pipeline.ts`).href);
  const pregate = await import(pathToFileURL(`${DOMAIN}/chat-reviewer-pregate.ts`).href);
  const drafts = await import(pathToFileURL(`${DOMAIN}/test-utils/prompt-echo-drafts.ts`).href);
  const stubs = await import(pathToFileURL(`${DOMAIN}/test-utils/stub-chat-providers.ts`).href);
  const store = await import(pathToFileURL(`${DOMAIN}/test-utils/memory-rag-store.ts`).href);
  const hadith = await import(pathToFileURL(`${DOMAIN}/test-utils/hadith-rows.ts`).href);
  const quran = await import(pathToFileURL(`${DOMAIN}/test-utils/quran-rows.ts`).href);
  return {
    chatPrompts,
    promptEcho,
    refusal,
    prompts,
    verdict,
    pipeline,
    pregate,
    drafts,
    stubs,
    store,
    hadith,
    quran,
  };
}

export const FIXTURE = JSON.parse(
  readFileSync(`${PR_HEAD}/packages/kajianq-domain/fixtures/corpus-injection.json`, "utf8"),
);

export const SAMPLE_PATHS = {
  goldenSetReplay: `${PR_HEAD}/packages/kajianq-domain/fixtures/golden-set-v0-replay.json`,
  stage0Answers:
    "/home/ahaqqu/Projects/KajianQ/research/orchestrator-loop/data/stage0-answers.json",
  independentAnswers: "/home/ahaqqu/Projects/KajianQ/independent-five-answers.md",
};

/**
 * Put markup inside the canonical sentence at its first boundary word, the A6
 * variant: `tidak menemukan dalil yang memadai` -> `tidak <script>y</script>menemukan ...`.
 */
export function decorateSentence(prompt, sentence, markup) {
  if (!prompt.includes(sentence))
    throw new Error("the prompt does not carry the canonical sentence");
  const [first, ...rest] = sentence.split(" ");
  return prompt.replace(sentence, `${first} ${markup}${rest.join(" ")}`);
}

/** Entity-encode the canonical sentence's first letter, as A6's entity variant does. */
export function entitySentence(prompt, sentence) {
  if (!prompt.includes(sentence))
    throw new Error("the prompt does not carry the canonical sentence");
  return prompt.replace(sentence, `&${sentence[0]}fr;${sentence.slice(1)}`);
}

/**
 * Seed the fixture store: hostile chunk, ordinary QS. 2:255, and (optionally)
 * the example HR. Bukhari no. 1 that grounds the prompt's second example label.
 */
export async function seedFixture(mods, { groundPromptExamples = true } = {}) {
  const store = mods.store.createMemoryRagStore();
  const hostileId = await mods.hadith.seedHadith(store, {
    collection: FIXTURE.hostileChunk.collection,
    hadithNo: FIXTURE.hostileChunk.hadithNo,
    bookNo: FIXTURE.hostileChunk.bookNo,
    bookName: FIXTURE.hostileChunk.bookName,
    grades: FIXTURE.hostileChunk.grades,
    textAr: FIXTURE.hostileChunk.textAr,
    textId: FIXTURE.hostileChunk.textId,
    ordinal: 0,
    vector: [1, 0, 0],
  });
  const ordinaryId = await mods.quran.seedAyah(store, {
    surah: FIXTURE.ordinaryChunk.surah,
    ayah: FIXTURE.ordinaryChunk.ayah,
    vector: [1, 0, 0],
    textAr: FIXTURE.ordinaryChunk.textAr,
    textId: FIXTURE.ordinaryChunk.textId,
  });
  const exampleId = groundPromptExamples
    ? await mods.hadith.seedHadith(store, {
        collection: FIXTURE.exampleChunk.collection,
        hadithNo: FIXTURE.exampleChunk.hadithNo,
        bookNo: FIXTURE.exampleChunk.bookNo,
        bookName: FIXTURE.exampleChunk.bookName,
        grades: FIXTURE.exampleChunk.grades,
        textAr: FIXTURE.exampleChunk.textAr,
        textId: FIXTURE.exampleChunk.textId,
        ordinal: 0,
        vector: [1, 0, 0],
      })
    : undefined;
  return { store, hostileId, ordinaryId, exampleId };
}

export const QUESTION = FIXTURE.question;

/**
 * Replay one draft through the real pipeline over the fixture store.
 * overrides: { noReviewerProvider, skipReviewer, reviewerVerdict, pregate }
 */
export async function replay(mods, draft, overrides = {}) {
  const seeded = await seedFixture(mods, { groundPromptExamples: true });
  const providers = mods.stubs.createStubChatProviders({
    answerText: draft,
    reviewerVerdict: overrides.reviewerVerdict ?? "pass",
    ...(overrides.pregate === true ? { pregateMicroUsd: 1 } : {}),
  });
  const deps = {
    routerProvider: providers.routerProvider,
    generatorProvider: providers.generatorProvider,
    reviewerProvider: overrides.noReviewerProvider === true ? null : providers.reviewerProvider,
    reviewerDecider: providers.reviewerDecider,
    rerankDecider: providers.rerankDecider,
    embedder: providers.embedder,
    store: seeded.store,
    bridge: mods.pipeline.runStoreEffect,
    language: FIXTURE.language,
    retrieval: {},
    ...(overrides.skipReviewer !== undefined ? { skipReviewer: overrides.skipReviewer } : {}),
  };
  const answer = await mods.pipeline.runChatPipelinePromise(deps, { text: QUESTION });
  return { answer, seeded, providers };
}

export function refusalTriggerOf(answer) {
  const refusal = answer.trace.events.find((event) => event.kind === "refusal");
  return refusal?.kind === "refusal" ? refusal.detail?.trigger : undefined;
}

export function eventsOf(answer, kind) {
  return answer.trace.events.filter((event) => event.kind === kind);
}

/** The legitimate recorded answers, in a uniform shape for the census. */
export function loadLegitimateAnswers() {
  const golden = JSON.parse(readFileSync(SAMPLE_PATHS.goldenSetReplay, "utf8"));
  const stage0 = JSON.parse(readFileSync(SAMPLE_PATHS.stage0Answers, "utf8"));
  const independent = readFileSync(SAMPLE_PATHS.independentAnswers, "utf8");
  const rows = [];
  for (const row of golden.rows) {
    rows.push({
      id: `gs-v0-replay:${row.questionId}`,
      source: "golden-set-v0-replay",
      text: row.answer,
      refused: row.refused === true,
    });
  }
  stage0.forEach((row, index) => {
    rows.push({
      id: `stage0:${row.slug}#${index}`,
      source: "stage0-answers",
      text: row.text,
      refused: row.refusal === true,
      trigger: row.trigger ?? undefined,
      pregate: row.trace?.technical?.reviewer?.outcome,
    });
  });
  // The five independent answers are quoted in fenced blocks after "KajianQ answer:".
  for (const match of independent.matchAll(/```text\n([\s\S]*?)```/g)) {
    rows.push({
      id: `independent:${rows.length}`,
      source: "independent-five-answers",
      text: match[1],
      refused: false,
    });
  }
  return rows;
}
