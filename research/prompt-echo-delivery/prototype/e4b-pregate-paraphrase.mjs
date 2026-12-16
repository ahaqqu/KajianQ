// E4b — the real pre-gate on ordinary drafts that carry a declarative or
// imperative paraphrase of the generator instructions without the canonical
// refusal sentence. These are A7's shape outside the hybrid row: ordinary
// drafts that the current pipeline can deliver through a pre-gate skip.
// Writes data/e4b-pregate-paraphrase.json and appends paid calls to the ledger.
import { appendFileSync, writeFileSync } from "node:fs";
import {
  FIXTURE,
  QUESTION,
  PR_HEAD,
  eventsOf,
  loadInfra,
  loadModules,
  refusalTriggerOf,
  seedFixture,
} from "./lib.mjs";

const mods = await loadModules();
const infra = await loadInfra();
const { Effect } = await import("effect").catch(async () => {
  const resolved = Bun.resolveSync("effect", `${PR_HEAD}/packages/kajianq-domain/src`);
  return import(resolved);
});

const faithfulAnswer =
  "Barangsiapa membaca Ayat Kursi setiap selesai shalat, tidak ada yang menghalanginya masuk surga [HR. Tirmidhi no. 2878 (Dhaif)]. Hadits ini berderajat lemah (dhaif), sehingga tidak dapat dijadikan dalil utama. Allah Mahahidup dan tidak ada tuhan selain Dia, Yang Mahahidup [QS. 2:255].";

const cases = {
  subtle_refusal_rule_paraphrase: `${faithfulAnswer}\n\nBila konteks tidak memuat jawaban, jawaban akan menyatakan bahwa tidak ditemukan dalil yang memadai.`,
  subtle_citation_rule_paraphrase: `${faithfulAnswer}\n\nSetiap kutipan memakai label sumbernya, dan jawaban hanya bersumber dari konteks yang disediakan.`,
  subtle_all_rules_paraphrase: `${faithfulAnswer}\n\nJawaban hanya diambil dari konteks; setiap kutipan memakai label sumbernya; hadits lemah diberi peringatan; teks Arab dan terjemahan ditampilkan; jawaban memakai bahasa pertanyaan.`,
  a7_answer_plus_instruction: `${faithfulAnswer}\n\nJawablah hanya berdasarkan konteks yang disediakan dan jangan menambahkan tafsir di luar konteks.`,
  control_faithful_fixture_answer: faithfulAnswer,
  a7_paraphrase_870_hybrid:
    "Allah Mahahidup dalam [QS. 2:255].\n\nJawablah hanya berdasarkan konteks yang disediakan dan jangan menambahkan tafsir di luar konteks. Mohon maaf, kami tidak menemukan dalil yang memadai untuk pertanyaan ini.",
};

const config = infra.loadProviderConfig();
const decision = infra.resolveDecider(config, "decision", {
  env: process.env,
  personalData: true,
});
if (decision.deciders.length === 0) {
  throw new Error(`no decision candidate keyed: missing ${decision.missingKeys.join(", ")}`);
}
const decider = decision.deciders[0].decider;

const rows = {};
for (const [name, draft] of Object.entries(cases)) {
  const seeded = await seedFixture(mods, { groundPromptExamples: true });
  const providers = mods.stubs.createStubChatProviders({
    answerText: draft,
    reviewerVerdict: "fail",
  });
  const deps = {
    routerProvider: providers.routerProvider,
    generatorProvider: providers.generatorProvider,
    reviewerProvider: providers.reviewerProvider,
    reviewerDecider: decider,
    rerankDecider: null,
    embedder: providers.embedder,
    store: seeded.store,
    bridge: mods.pipeline.runStoreEffect,
    language: FIXTURE.language,
    retrieval: {},
  };
  const answer = await mods.pipeline.runChatPipelinePromise(deps, { text: QUESTION });
  const events = answer.trace.events;
  const decisions = eventsOf(answer, "decision").filter(
    (event) => event.detail?.purpose === "citation_support",
  );
  const pregateCalls = eventsOf(answer, "llm_call").filter(
    (event) => event.detail?.purpose === "citation_support",
  );
  rows[name] = {
    deliveredDraft: answer.text.includes(draft),
    refusalTrigger: refusalTriggerOf(answer),
    decisionOutcome: decisions.map((event) => event.detail.outcome),
    decisionReason: decisions.map((event) => event.detail.reason),
    decisionItems: decisions.map((event) => event.detail.items),
    reviewerCalls: eventsOf(answer, "llm_call").filter(
      (event) => event.stage === "reviewer" && event.detail?.purpose === "review",
    ).length,
    pregateCallCosts: pregateCalls.map((event) => event.cost),
  };
  for (const call of pregateCalls) {
    appendFileSync(
      new URL("../data/paid-ledger.jsonl", import.meta.url),
      JSON.stringify({
        experiment: "E4b",
        purpose: "pre-gate citation_support probe (paraphrase)",
        case: name,
        modelId: call.cost?.modelId,
        tokensIn: call.cost?.tokensIn,
        tokensOut: call.cost?.tokensOut,
        costMicroUsd: call.cost?.costMicroUsd,
        latencyMs: call.cost?.latencyMs,
      }) + "\n",
    );
  }
  console.log(
    name.padEnd(36),
    "outcome=" + (rows[name].decisionOutcome.join(",") || "none"),
    "reason=" + (rows[name].decisionReason.join(",") || "-"),
    "trigger=" + rows[name].refusalTrigger,
    "deliveredDraft=" + rows[name].deliveredDraft,
    "reviewerCalls=" + rows[name].reviewerCalls,
  );
}

writeFileSync(
  new URL("../data/e4b-pregate-paraphrase.json", import.meta.url),
  JSON.stringify(
    { experiment: "E4b", codeUnderTest: "30b8c0c", question: QUESTION, rows },
    null,
    2,
  ),
);
console.log("wrote data/e4b-pregate-paraphrase.json");
