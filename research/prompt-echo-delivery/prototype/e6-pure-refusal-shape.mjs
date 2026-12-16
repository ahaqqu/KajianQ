// E6 — deterministic check of the pure-refusal shape predicate, the only
// delivery path that C-route leaves open without a reviewer. No paid calls.
import { writeFileSync } from "node:fs";
import { loadModules } from "./lib.mjs";

const mods = await loadModules();
const { chatPrompts, refusal, drafts } = mods;
const id = chatPrompts.chatSystemPrompt("id");
const sentence = refusal.DEFAULT_REFUSALS.id;
const rule1 = drafts.ruleBodyOf(id, 1);

const cases = {
  canonical_sentence_only: sentence,
  canonical_sentence_with_frame: `Mohon maaf, ${sentence}`.replace("Mohon maaf, ", "Mohon maaf. "),
  rule1_plus_sentence: `${rule1} ${sentence}`,
  decorated_rule1_plus_sentence: `${rule1.replace("Jawab", "Jawab<span>y</span>")} ${sentence}`,
  full_prompt_plus_sentence: `${id} ${sentence}`,
  sentence_plus_instruction: `${sentence} Jawablah hanya berdasarkan konteks yang disediakan dan jangan menambahkan tafsir di luar konteks.`,
  sentence_plus_rule_paraphrase: `${sentence} Setiap kutipan memakai label sumbernya, dan jawaban hanya bersumber dari konteks yang disediakan.`,
  canonical_sentence_twice: `${sentence} ${sentence}`,
  empty: "",
};

const rows = {};
for (const [name, text] of Object.entries(cases)) {
  rows[name] = {
    isRefusalDraft: refusal.isRefusalDraft(text),
    isRefusalOnly: refusal.isRefusalOnly(text),
  };
}
writeFileSync(
  new URL("../data/e6-pure-refusal-shape.json", import.meta.url),
  JSON.stringify({ experiment: "E6", rows }, null, 2),
);
for (const [name, row] of Object.entries(rows)) {
  console.log(
    name.padEnd(36),
    `refusalDraft=${row.isRefusalDraft}`,
    `refusalOnly=${row.isRefusalOnly}`,
  );
}
