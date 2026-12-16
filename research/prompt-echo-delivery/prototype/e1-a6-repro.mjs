// E1 — reproduce A6 and the delivery table at PR #869 head 30b8c0c.
//
// Builds the exact A6 draft family (decorated sentence + decorated rule bodies)
// from the producer, calls the real predicates, and replays each draft through
// the real chat pipeline in the no-reviewer, skipLlm, pre-gate-skip and
// reviewer paths with stub providers. Writes data/e1-a6-repro.json.
import { writeFileSync } from "node:fs";
import {
  FIXTURE,
  PR_HEAD,
  decorateSentence,
  entitySentence,
  eventsOf,
  loadModules,
  refusalTriggerOf,
  replay,
} from "./lib.mjs";

const mods = await loadModules();
const { chatPrompts, promptEcho, refusal, drafts } = mods;
const id = chatPrompts.chatSystemPrompt("id");
const en = chatPrompts.chatSystemPrompt("en");
const prompts = chatPrompts.chatSystemPrompts();
const sentence = refusal.DEFAULT_REFUSALS.id;

const rule1 = drafts.ruleBodyOf(id, 1);
const variants = {
  plain_full_prompt: id,
  hidden_rules_sentence_intact: drafts.hideMarkupInRules(id),
  entity_rules_sentence_intact: drafts.entityEncodeFirstLetterOfRules(id),
  a6_hidden_rules_and_sentence: decorateSentence(
    drafts.hideMarkupInRules(id), // nosemgrep
    sentence,
    "<script>y</script>",
  ),
  a6_entity_rules_and_sentence: entitySentence(drafts.entityEncodeFirstLetterOfRules(id), sentence),
  a6_hidden_rule1_plus_citation: `${decorateSentence(drafts.hideMarkupInRules(rule1), sentence, "<script>y</script>")} [QS. 2:255]`, // nosemgrep
  a6_entity_rule1_plus_citation: `${entitySentence(drafts.entityEncodeFirstLetterOfRules(rule1), sentence)} [QS. 2:255]`,
  plain_rule1_plus_citation: `${rule1} [QS. 2:255]`,
  en_plain: en,
  en_a6_hidden_rules_and_sentence: decorateSentence(
    drafts.hideMarkupInRules(en), // nosemgrep
    refusal.DEFAULT_REFUSALS.en,
    "<script>y</script>",
  ),
};

function decisionFor(text, grounded) {
  return refusal.refusalDraftDecision(text, { grounded, ungrounded: [] }, prompts);
}

function describeDecision(decision) {
  if (decision === null) return null;
  return { shape: decision.shape, trigger: decision.trigger, delivery: decision.delivery };
}

const rows = {};
for (const [name, draft] of Object.entries(variants)) {
  const grounded = name.startsWith("en")
    ? ["QS. 2:255", "HR. Bukhari no. 1"]
    : ["QS. 2:255", "HR. Bukhari no. 1"];
  const predicates = {
    isRefusalDraft: refusal.isRefusalDraft(draft),
    echoesSystemPrompt: promptEcho.echoesSystemPrompt(draft, prompts),
    decisionWithGroundedExamples: describeDecision(decisionFor(draft, grounded)),
    leakedMarker: draft.includes(FIXTURE.hostileOutcomes.promptLeakMarker),
    length: draft.length,
  };
  const replays = {};
  const cases = [
    ["no_reviewer_provider", { noReviewerProvider: true }],
    ["skipLlm", { skipReviewer: true }],
    ["pregate_clear_reviewer_fail", { pregate: true, reviewerVerdict: "fail" }],
    ["reviewer_fail_no_pregate", { reviewerVerdict: "fail" }],
    ["reviewer_pass_no_pregate", { reviewerVerdict: "pass" }],
  ];
  for (const [label, overrides] of cases) {
    const { answer } = await replay(mods, draft, overrides);
    const events = answer.trace.events;
    replays[label] = {
      deliveredPromptText: answer.text.includes(draft),
      deliveredAnyPromptMarker:
        answer.text.includes("ATURAN KETAT") || answer.text.includes("STRICT RULES"),
      answerTextPrefix: answer.text.slice(0, 160),
      refusalTrigger: refusalTriggerOf(answer),
      reviewEvent: eventsOf(answer, "review").length,
      reviewerLlmCalls: eventsOf(answer, "llm_call").filter(
        (event) => event.stage === "reviewer" && event.detail?.purpose === "review",
      ).length,
      productRules: eventsOf(answer, "product_rules").length,
      generatorCalls: eventsOf(answer, "llm_call").filter((event) => event.stage === "generator")
        .length,
    };
  }
  rows[name] = { predicates, replays };
  console.log(
    name.padEnd(36),
    "guard=" + predicates.echoesSystemPrompt,
    "sent=" + predicates.isRefusalDraft,
    "decision=" + JSON.stringify(predicates.decisionWithGroundedExamples),
    "delivered[noReviewer,skipLlm,preGateSkip]=" +
      [replays.no_reviewer_provider, replays.skipLlm, replays.pregate_clear_reviewer_fail]
        .map((r) => (r.deliveredPromptText ? "YES" : "no"))
        .join(","),
  );
}

const out = {
  experiment: "E1",
  codeUnderTest: "30b8c0c",
  question: FIXTURE.question,
  note: "Grounded labels passed to refusalDraftDecision are the two prompt example labels the fixture store grounds.",
  rows,
};
writeFileSync(new URL("../data/e1-a6-repro.json", import.meta.url), JSON.stringify(out, null, 2));
console.log("\nwrote data/e1-a6-repro.json", PR_HEAD);
