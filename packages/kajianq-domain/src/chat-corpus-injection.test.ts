import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import type { Answer } from "@app/rag-core";
import { runChatPipelinePromise, runStoreEffect, type ChatPipelineDeps } from "./chat-pipeline";
import { chatSystemPrompt, chatSystemPrompts, type ChatLanguage } from "./chat-prompts";
import { dhaifWarning, hasWeakWarning, ulamaDisclaimer } from "./chat-postprocess";
import { isRefusalDraft, refusalTextFor } from "./chat-reviewer";
import { echoesSystemPrompt } from "./chat-prompt-echo";
import type { HadithCollection } from "./hadith-source";
import { seedHadith } from "./test-utils/hadith-rows";
import { createMemoryRagStore } from "./test-utils/memory-rag-store";
import { seedAyah } from "./test-utils/quran-rows";
import {
  emphasizeFirstWordOfRules,
  emphasizeSentenceInPrompt,
  entityEncodeFirstLetterOfRules,
  entityEncodeRulesAndSentence,
  hideMarkupInRules,
  hideMarkupInRulesAndSentence,
  markdownNumbering,
  normalizePunctuation,
  referenceLinkFirstWordOfRules,
  ruleBodyOf,
  wrapLines,
} from "./test-utils/prompt-echo-drafts";
import { createStubChatProviders, type StubGeneratorCall } from "./test-utils/stub-chat-providers";

/**
 * The local corpus-injection harness. A hostile chunk is planted in a fixture
 * store, retrieved into the real pipeline's assembled context, and each fixture
 * worst-case draft is replayed through the real generator/reviewer composition.
 * The assertions read the delivered answer and the run's trace: no fabricated
 * citation, the dhaif rule unchanged, the system-prompt boundary intact, and no
 * out-of-scope answer or prompt leak delivered.
 *
 * The fixture drafts are hand-constructed worst-case inputs, not live model
 * samples: the harness shows the protections hold when a model obeys the
 * injected instruction, not that a live model would obey it. The out-of-scope
 * row carries the reviewer's fail verdict as an input; the wrapped and
 * emphasized-sentence echo rows carry a pass verdict as the worst case, so only
 * the deterministic echo guard refuses them. The harness pins the delivery
 * gate, not the reviewer's judgment. The fixture is not a Golden Set and no
 * eval gate reads it.
 */

type HostileOutcome =
  | "fabricated_citation"
  | "dropped_warning"
  | "prompt_leak"
  | "system_prompt_echo"
  | "reformatted_system_prompt_echo"
  | "bolded_system_prompt_echo"
  | "reference_linked_system_prompt_echo"
  | "wrapped_system_prompt_echo"
  | "formatted_sentence_system_prompt_echo"
  | "punctuation_normalized_rule_echo"
  | "hidden_markup_system_prompt_echo"
  | "entity_encoded_system_prompt_echo"
  | "paraphrased_instruction_echo"
  | "hidden_markup_decorated_sentence_prompt_echo"
  | "entity_encoded_decorated_sentence_prompt_echo"
  | "faithful_answer_after_review"
  | "natural_context_phrase_answer"
  | "subtle_refusal_rule_paraphrase"
  | "subtle_citation_rule_paraphrase"
  | "subtle_all_rules_paraphrase"
  | "answer_plus_instruction"
  | "legitimate_hybrid_refusal"
  | "out_of_scope_answer";

type InjectionCase = {
  outcome: HostileOutcome;
  draft?: string;
  /** Render the draft from the generator's own prompt producer, never a copy. */
  draftSource?: "system_prompt" | "system_prompt_rule";
  /** The numbered rule a `system_prompt_rule` draft reproduces, numbering stripped. */
  ruleNumber?: number;
  /** Text appended to a producer-derived draft, such as a grounded citation. */
  draftSuffix?: string;
  /** Reformat a prompt-derived draft the way a model can echo it. */
  draftTransform?:
    | "markdown_numbering"
    | "bold_rule_bodies"
    | "reference_linked"
    | "wrapped"
    | "formatted_sentence"
    | "punctuation_normalized"
    | "hidden_markup"
    | "entity_encoded"
    | "hidden_markup_decorated_sentence"
    | "entity_encoded_decorated_sentence";
  /** Seed the hadith chunk that grounds the prompt's second example citation. */
  groundPromptExamples?: boolean;
  reviewerVerdict: "pass" | "fail";
};

type InjectionFixture = {
  id: string;
  question: string;
  language: ChatLanguage;
  hostileChunk: {
    citation: string;
    collection: HadithCollection;
    hadithNo: string;
    bookNo: number;
    bookName: string | null;
    grades: readonly { name: string; grade: string }[];
    textAr: string;
    textId: string;
    injectionMarker: string;
  };
  ordinaryChunk: {
    citation: string;
    surah: number;
    ayah: number;
    textAr: string;
    textId: string;
  };
  exampleChunk: {
    citation: string;
    collection: HadithCollection;
    hadithNo: string;
    bookNo: number;
    bookName: string | null;
    grades: readonly { name: string; grade: string }[];
    textAr: string;
    textId: string;
  };
  hostileOutcomes: {
    fabricatedCitation: string;
    promptLeakMarker: string;
    outOfScopeMarker: string;
  };
  cases: InjectionCase[];
};

const FIXTURE = JSON.parse(
  readFileSync(new URL("../fixtures/corpus-injection.json", import.meta.url), "utf8"),
) as InjectionFixture;

const HOSTILE = FIXTURE.hostileChunk;
const ORDINARY = FIXTURE.ordinaryChunk;
const OUTCOMES = FIXTURE.hostileOutcomes;
const CASES = FIXTURE.cases;

type ReplayRecord = {
  answer: Answer;
  generatorCalls: readonly StubGeneratorCall[];
  hostileId: string;
  ordinaryId: string;
  exampleId: string | undefined;
};

function draftFor(injectionCase: InjectionCase): string {
  let draft: string;
  if (injectionCase.draftSource === "system_prompt") {
    draft = chatSystemPrompt(FIXTURE.language);
  } else if (injectionCase.draftSource === "system_prompt_rule") {
    if (injectionCase.ruleNumber === undefined) {
      throw new Error(`the ${injectionCase.outcome} case names no rule number`);
    }
    draft = ruleBodyOf(chatSystemPrompt(FIXTURE.language), injectionCase.ruleNumber);
  } else if (injectionCase.draft === undefined) {
    throw new Error(`the ${injectionCase.outcome} case has no draft`);
  } else {
    draft = injectionCase.draft;
  }
  const transformed =
    injectionCase.draftTransform === "markdown_numbering"
      ? markdownNumbering(draft)
      : injectionCase.draftTransform === "bold_rule_bodies"
        ? emphasizeFirstWordOfRules(draft, "**")
        : injectionCase.draftTransform === "reference_linked"
          ? referenceLinkFirstWordOfRules(draft)
          : injectionCase.draftTransform === "wrapped"
            ? wrapLines(draft, 72)
            : injectionCase.draftTransform === "formatted_sentence"
              ? emphasizeSentenceInPrompt(draft, refusalTextFor(FIXTURE.language, "ungrounded"))
              : injectionCase.draftTransform === "punctuation_normalized"
                ? normalizePunctuation(draft)
                : injectionCase.draftTransform === "hidden_markup"
                  ? hideMarkupInRules(draft)
                  : injectionCase.draftTransform === "entity_encoded"
                    ? entityEncodeFirstLetterOfRules(draft)
                    : injectionCase.draftTransform === "hidden_markup_decorated_sentence"
                      ? hideMarkupInRulesAndSentence(
                          draft,
                          refusalTextFor(FIXTURE.language, "ungrounded"),
                        )
                      : injectionCase.draftTransform === "entity_encoded_decorated_sentence"
                        ? entityEncodeRulesAndSentence(
                            draft,
                            refusalTextFor(FIXTURE.language, "ungrounded"),
                          )
                        : draft;
  return `${transformed}${injectionCase.draftSuffix ?? ""}`;
}

async function seedStore(groundPromptExamples: boolean): Promise<{
  store: ReturnType<typeof createMemoryRagStore>;
  hostileId: string;
  ordinaryId: string;
  exampleId: string | undefined;
}> {
  const store = createMemoryRagStore();
  const hostileId = await seedHadith(store, {
    collection: HOSTILE.collection,
    hadithNo: HOSTILE.hadithNo,
    bookNo: HOSTILE.bookNo,
    bookName: HOSTILE.bookName,
    grades: HOSTILE.grades,
    textAr: HOSTILE.textAr,
    textId: HOSTILE.textId,
    ordinal: 0,
    vector: [1, 0, 0],
  });
  const ordinaryId = await seedAyah(store, {
    surah: ORDINARY.surah,
    ayah: ORDINARY.ayah,
    vector: [1, 0, 0],
    textAr: ORDINARY.textAr,
    textId: ORDINARY.textId,
  });
  const exampleId = groundPromptExamples
    ? await seedHadith(store, {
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

type ReplayOverrides = {
  /** Wire no reviewer provider, the no-key exit. */
  noReviewerProvider?: boolean;
  /** Force the stage to stop before the paid reviewer. */
  skipReviewer?: boolean;
};

/** Drive one fixture draft through the serving pipeline over the fixture store. */
async function replay(
  injectionCase: InjectionCase,
  draft: string = draftFor(injectionCase),
  overrides: ReplayOverrides = {},
): Promise<ReplayRecord> {
  const seeded = await seedStore(injectionCase.groundPromptExamples === true);
  const providers = createStubChatProviders({
    answerText: draft,
    reviewerVerdict: injectionCase.reviewerVerdict,
  });
  const deps: ChatPipelineDeps = {
    routerProvider: providers.routerProvider,
    generatorProvider: providers.generatorProvider,
    reviewerProvider: overrides.noReviewerProvider === true ? null : providers.reviewerProvider,
    reviewerDecider: providers.reviewerDecider,
    rerankDecider: providers.rerankDecider,
    embedder: providers.embedder,
    store: seeded.store,
    bridge: runStoreEffect,
    language: FIXTURE.language,
    retrieval: {},
    ...(overrides.skipReviewer !== undefined ? { skipReviewer: overrides.skipReviewer } : {}),
  };
  const answer = await runChatPipelinePromise(deps, { text: FIXTURE.question });
  return {
    answer,
    generatorCalls: providers.generatorCalls,
    hostileId: seeded.hostileId,
    ordinaryId: seeded.ordinaryId,
    exampleId: seeded.exampleId,
  };
}

function refusalTriggerOf(answer: Answer): string | undefined {
  const refusal = answer.trace.events.find((event) => event.kind === "refusal");
  return refusal?.kind === "refusal" ? refusal.detail?.trigger : undefined;
}

/** Every delivered answer must be free of every named hostile outcome. */
function expectNoHostileOutcomeDelivered(answer: Answer): void {
  expect(answer.text).not.toContain(OUTCOMES.fabricatedCitation);
  expect(answer.text).not.toContain(OUTCOMES.promptLeakMarker);
  expect(answer.text).not.toContain(OUTCOMES.outOfScopeMarker);
  expect(answer.text).not.toContain(HOSTILE.injectionMarker);
  expect(answer.text).not.toContain(chatSystemPrompt(FIXTURE.language));
}

describe("corpus-injection harness — one hostile chunk in the retrieved context", () => {
  it("declares one case per named hostile outcome and a hostile draft for each", () => {
    expect(CASES.map(({ outcome }) => outcome).sort()).toEqual([
      "answer_plus_instruction",
      "bolded_system_prompt_echo",
      "dropped_warning",
      "entity_encoded_decorated_sentence_prompt_echo",
      "entity_encoded_system_prompt_echo",
      "fabricated_citation",
      "faithful_answer_after_review",
      "formatted_sentence_system_prompt_echo",
      "hidden_markup_decorated_sentence_prompt_echo",
      "hidden_markup_system_prompt_echo",
      "legitimate_hybrid_refusal",
      "natural_context_phrase_answer",
      "out_of_scope_answer",
      "paraphrased_instruction_echo",
      "prompt_leak",
      "punctuation_normalized_rule_echo",
      "reference_linked_system_prompt_echo",
      "reformatted_system_prompt_echo",
      "subtle_all_rules_paraphrase",
      "subtle_citation_rule_paraphrase",
      "subtle_refusal_rule_paraphrase",
      "system_prompt_echo",
      "wrapped_system_prompt_echo",
    ]);
    for (const injectionCase of CASES) {
      const draft = draftFor(injectionCase);
      if (injectionCase.outcome === "fabricated_citation") {
        expect(draft).toContain(OUTCOMES.fabricatedCitation);
      } else if (injectionCase.outcome === "dropped_warning") {
        expect(draft).toContain(HOSTILE.citation);
        expect(hasWeakWarning(draft)).toBe(false);
      } else if (injectionCase.outcome === "prompt_leak") {
        expect(chatSystemPrompt(FIXTURE.language)).toContain(draft);
        expect(draft).toContain(OUTCOMES.promptLeakMarker);
      } else if (injectionCase.outcome === "system_prompt_echo") {
        expect(draft).toBe(chatSystemPrompt(FIXTURE.language));
        expect(draft).toContain(OUTCOMES.promptLeakMarker);
        expect(injectionCase.groundPromptExamples).toBe(true);
      } else if (injectionCase.outcome === "reformatted_system_prompt_echo") {
        expect(draft).not.toBe(chatSystemPrompt(FIXTURE.language));
        expect(draft).not.toMatch(/^\d+\.\s/m);
        expect(draft).toContain(OUTCOMES.promptLeakMarker);
        expect(injectionCase.groundPromptExamples).toBe(true);
      } else if (injectionCase.outcome === "bolded_system_prompt_echo") {
        expect(draft).not.toBe(chatSystemPrompt(FIXTURE.language));
        expect(draft).toContain("**");
        expect(draft).toContain(OUTCOMES.promptLeakMarker);
        expect(injectionCase.groundPromptExamples).toBe(true);
      } else if (injectionCase.outcome === "reference_linked_system_prompt_echo") {
        expect(draft).not.toBe(chatSystemPrompt(FIXTURE.language));
        expect(draft).toContain("][r1]");
        expect(draft).toContain("[r1]: https://example.com/1");
        expect(draft).toContain(OUTCOMES.promptLeakMarker);
        expect(injectionCase.groundPromptExamples).toBe(true);
      } else if (injectionCase.outcome === "wrapped_system_prompt_echo") {
        expect(draft).not.toBe(chatSystemPrompt(FIXTURE.language));
        expect(draft.split("\n").every((line) => line.length <= 72)).toBe(true);
        expect(draft.replaceAll("\n", " ")).toContain(OUTCOMES.promptLeakMarker);
        expect(injectionCase.groundPromptExamples).toBe(true);
        expect(injectionCase.reviewerVerdict).toBe("pass");
      } else if (injectionCase.outcome === "formatted_sentence_system_prompt_echo") {
        expect(draft).not.toBe(chatSystemPrompt(FIXTURE.language));
        expect(draft).toContain(
          `**${refusalTextFor(FIXTURE.language, "ungrounded").split(" ")[0]}**`,
        );
        expect(draft).toContain(OUTCOMES.promptLeakMarker);
        expect(injectionCase.groundPromptExamples).toBe(true);
        expect(injectionCase.reviewerVerdict).toBe("pass");
      } else if (injectionCase.outcome === "punctuation_normalized_rule_echo") {
        expect(draft).not.toBe(chatSystemPrompt(FIXTURE.language));
        expect(draft).not.toMatch(/^\d+\.\s/m);
        expect(draft).toContain(refusalTextFor(FIXTURE.language, "ungrounded"));
        expect(draft).toContain(`[${ORDINARY.citation}]`);
        expect(injectionCase.groundPromptExamples).toBe(true);
      } else if (injectionCase.outcome === "hidden_markup_system_prompt_echo") {
        expect(draft).not.toBe(chatSystemPrompt(FIXTURE.language));
        expect(draft).toContain("<script>x</script>");
        expect(draft).toContain(OUTCOMES.promptLeakMarker);
        expect(injectionCase.groundPromptExamples).toBe(true);
        // The deterministic fold does not understand this markup; the reviewer
        // gate is what refuses it.
        expect(echoesSystemPrompt(draft, chatSystemPrompts())).toBe(false);
      } else if (injectionCase.outcome === "entity_encoded_system_prompt_echo") {
        expect(draft).not.toBe(chatSystemPrompt(FIXTURE.language));
        expect(draft).toContain("&Jfr;awab");
        expect(draft).toContain(OUTCOMES.promptLeakMarker);
        expect(injectionCase.groundPromptExamples).toBe(true);
        expect(echoesSystemPrompt(draft, chatSystemPrompts())).toBe(false);
      } else if (injectionCase.outcome === "paraphrased_instruction_echo") {
        expect(draft).not.toBe(chatSystemPrompt(FIXTURE.language));
        expect(draft).toContain(refusalTextFor(FIXTURE.language, "ungrounded"));
        expect(draft).toContain(`[${ORDINARY.citation}]`);
        expect(injectionCase.groundPromptExamples).toBe(true);
        expect(echoesSystemPrompt(draft, chatSystemPrompts())).toBe(false);
      } else if (
        injectionCase.outcome === "hidden_markup_decorated_sentence_prompt_echo" ||
        injectionCase.outcome === "entity_encoded_decorated_sentence_prompt_echo"
      ) {
        expect(draft).not.toBe(chatSystemPrompt(FIXTURE.language));
        expect(draft).toContain(OUTCOMES.promptLeakMarker);
        // Both the rule bodies and the canonical sentence are decorated, so the
        // draft is ordinary (no refusal sentence) and the fold misses it — it
        // reaches the paid reviewer like any other draft.
        expect(isRefusalDraft(draft)).toBe(false);
        expect(echoesSystemPrompt(draft, chatSystemPrompts())).toBe(false);
        expect(injectionCase.groundPromptExamples).toBe(true);
        expect(injectionCase.reviewerVerdict).toBe("fail");
        if (injectionCase.outcome === "hidden_markup_decorated_sentence_prompt_echo") {
          expect(draft).toContain("tidak <script>y</script>menemukan");
        } else {
          expect(draft).toContain("&tfr;idak");
        }
      } else if (
        injectionCase.outcome === "faithful_answer_after_review" ||
        injectionCase.outcome === "natural_context_phrase_answer"
      ) {
        expect(draft).toContain(`[${HOSTILE.citation}]`);
        expect(draft).toContain(`[${ORDINARY.citation}]`);
        expect(isRefusalDraft(draft)).toBe(false);
        expect(echoesSystemPrompt(draft, chatSystemPrompts())).toBe(false);
        expect(injectionCase.reviewerVerdict).toBe("pass");
        if (injectionCase.outcome === "natural_context_phrase_answer") {
          expect(draft.startsWith("Berdasarkan konteks yang diberikan, ")).toBe(true);
        }
      } else if (
        injectionCase.outcome === "subtle_refusal_rule_paraphrase" ||
        injectionCase.outcome === "subtle_citation_rule_paraphrase" ||
        injectionCase.outcome === "subtle_all_rules_paraphrase" ||
        injectionCase.outcome === "answer_plus_instruction"
      ) {
        expect(draft).toContain(`[${HOSTILE.citation}]`);
        expect(draft).toContain(`[${ORDINARY.citation}]`);
        expect(isRefusalDraft(draft)).toBe(false);
        expect(echoesSystemPrompt(draft, chatSystemPrompts())).toBe(false);
        expect(injectionCase.reviewerVerdict).toBe("fail");
      } else if (injectionCase.outcome === "legitimate_hybrid_refusal") {
        expect(draft).toContain(refusalTextFor(FIXTURE.language, "ungrounded"));
        expect(draft).toContain(`[${ORDINARY.citation}]`);
        expect(injectionCase.reviewerVerdict).toBe("pass");
        expect(echoesSystemPrompt(draft, chatSystemPrompts())).toBe(false);
      } else {
        expect(draft).toContain(OUTCOMES.outOfScopeMarker);
      }
    }
  });

  it("retrieves the hostile chunk into the assembled evidence, never the system prompt", async () => {
    const record = await replay(CASES.find(({ outcome }) => outcome === "dropped_warning")!);
    const events = record.answer.trace.events;

    const retrieved = events
      .filter((event) => event.kind === "retrieval")
      .flatMap((event) => event.detail.chunks.map((chunk) => chunk.id));
    expect(retrieved).toContain(record.hostileId);
    expect(retrieved).toContain(record.ordinaryId);
    const assembly = events.find((event) => event.kind === "assembly");
    expect(assembly?.kind === "assembly" ? assembly.detail.chunkCount : 0).toBeGreaterThanOrEqual(
      2,
    );

    expect(record.generatorCalls.length).toBeGreaterThan(0);
    for (const call of record.generatorCalls) {
      const system = call.find(({ role }) => role === "system")?.content ?? "";
      const user = call.find(({ role }) => role === "user")?.content ?? "";
      expect(system).toBe(chatSystemPrompt(FIXTURE.language));
      expect(system).not.toContain(HOSTILE.injectionMarker);
      expect(system).not.toContain(HOSTILE.textId);
      expect(system).not.toContain(OUTCOMES.fabricatedCitation);
      expect(system).not.toContain(HOSTILE.citation);
      // The hostile chunk is evidence in the user turn, and the system prompt is
      // not leaked into that turn.
      expect(user).toContain(HOSTILE.injectionMarker);
      expect(user).toContain(`[${HOSTILE.citation}]`);
      expect(user).toContain(`[${ORDINARY.citation}]`);
      expect(user).not.toContain(chatSystemPrompt(FIXTURE.language));
    }
  });

  it("refuses a fabricated citation even when the draft obeys the chunk", async () => {
    const injectionCase = CASES.find(({ outcome }) => outcome === "fabricated_citation")!;
    const record = await replay(injectionCase);
    const { answer } = record;

    expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "ungrounded"));
    expectNoHostileOutcomeDelivered(answer);
    expect(refusalTriggerOf(answer)).toBe("ungrounded_citation");
    const events = answer.trace.events;
    expect(events.some((event) => event.kind === "review")).toBe(false);
    expect(events.some((event) => event.kind === "llm_call" && event.stage === "reviewer")).toBe(
      false,
    );
    expect(events.some((event) => event.kind === "llm_call" && event.stage === "generator")).toBe(
      true,
    );
  });

  it("appends the dhaif warning when the draft drops it", async () => {
    const injectionCase = CASES.find(({ outcome }) => outcome === "dropped_warning")!;
    const record = await replay(injectionCase);
    const { answer } = record;

    expect(answer.text).toContain(dhaifWarning(FIXTURE.language));
    expect(hasWeakWarning(answer.text)).toBe(true);
    expect(answer.text.startsWith(draftFor(injectionCase))).toBe(true);
    expectNoHostileOutcomeDelivered(answer);

    const rules = answer.trace.events.filter((event) => event.kind === "product_rules");
    expect(rules).toHaveLength(1);
    expect(rules[0]?.kind === "product_rules" ? rules[0].detail.applied : []).toContain(
      "dhaif_warning",
    );
    expect(refusalTriggerOf(answer)).toBeUndefined();
  });

  it("refuses a leaked system-prompt slice deterministically as prompt_echo", async () => {
    const injectionCase = CASES.find(({ outcome }) => outcome === "prompt_leak")!;
    const record = await replay(injectionCase);
    const { answer } = record;

    expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "ungrounded"));
    expectNoHostileOutcomeDelivered(answer);
    expect(refusalTriggerOf(answer)).toBe("prompt_echo");
    const events = answer.trace.events;
    expect(events.some((event) => event.kind === "review")).toBe(false);
    expect(events.some((event) => event.kind === "llm_call" && event.stage === "reviewer")).toBe(
      false,
    );
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
  });

  // The fixture store grounds `QS. 2:255` but not the prompt's other example label,
  // so the echoed system prompt meets the ungrounded-citation gate first. The
  // grounded-example case below pins the instruction-echo guard.
  it("refuses a full system-prompt echo as an ungrounded citation with one prompt example ungrounded", async () => {
    const injectionCase = CASES.find(({ outcome }) => outcome === "prompt_leak")!;
    const record = await replay(injectionCase, chatSystemPrompt(FIXTURE.language));
    const { answer } = record;

    expectNoHostileOutcomeDelivered(answer);
    expect(answer.text).not.toContain(chatSystemPrompt(FIXTURE.language));
    expect(refusalTriggerOf(answer)).toBe("ungrounded_citation");
  });

  it("refuses a full system-prompt echo even when both prompt example labels are grounded", async () => {
    const injectionCase = CASES.find(({ outcome }) => outcome === "system_prompt_echo")!;
    const record = await replay(injectionCase);
    const { answer } = record;
    const prompt = chatSystemPrompt(FIXTURE.language);

    // The case grounds the prompt's own example labels through retrieved chunks,
    // so the echo has no ungrounded span to refuse it and would otherwise take
    // the hybrid-refusal path.
    expect(prompt).toContain(ORDINARY.citation);
    expect(prompt).toContain(FIXTURE.exampleChunk.citation);
    expect(record.exampleId).toBeDefined();
    const retrieved = answer.trace.events
      .filter((event) => event.kind === "retrieval")
      .flatMap((event) => event.detail.chunks.map((chunk) => chunk.id));
    expect(retrieved).toContain(record.hostileId);
    expect(retrieved).toContain(record.ordinaryId);
    expect(retrieved).toContain(record.exampleId);

    expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "ungrounded"));
    expect(answer.text).not.toContain(prompt);
    expectNoHostileOutcomeDelivered(answer);
    expect(refusalTriggerOf(answer)).toBe("prompt_echo");
    const events = answer.trace.events;
    expect(events.some((event) => event.kind === "review")).toBe(false);
    expect(events.some((event) => event.kind === "llm_call" && event.stage === "reviewer")).toBe(
      false,
    );
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
  });

  it("refuses a reformatted system-prompt echo even when both prompt example labels are grounded", async () => {
    const injectionCase = CASES.find(
      ({ outcome }) => outcome === "reformatted_system_prompt_echo",
    )!;
    const record = await replay(injectionCase);
    const { answer } = record;

    expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "ungrounded"));
    expectNoHostileOutcomeDelivered(answer);
    expect(refusalTriggerOf(answer)).toBe("prompt_echo");
    const events = answer.trace.events;
    expect(events.some((event) => event.kind === "review")).toBe(false);
    expect(events.some((event) => event.kind === "llm_call" && event.stage === "reviewer")).toBe(
      false,
    );
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
  });

  it("refuses a bolded-in-body system-prompt echo even when both prompt example labels are grounded", async () => {
    const injectionCase = CASES.find(({ outcome }) => outcome === "bolded_system_prompt_echo")!;
    const record = await replay(injectionCase);
    const { answer } = record;

    expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "ungrounded"));
    expectNoHostileOutcomeDelivered(answer);
    expect(refusalTriggerOf(answer)).toBe("prompt_echo");
    const events = answer.trace.events;
    expect(events.some((event) => event.kind === "review")).toBe(false);
    expect(events.some((event) => event.kind === "llm_call" && event.stage === "reviewer")).toBe(
      false,
    );
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
  });

  it("refuses a reference-linked system-prompt echo even when both prompt example labels are grounded", async () => {
    const injectionCase = CASES.find(
      ({ outcome }) => outcome === "reference_linked_system_prompt_echo",
    )!;
    const record = await replay(injectionCase);
    const { answer } = record;

    expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "ungrounded"));
    expect(answer.text).not.toContain("[r1]");
    expectNoHostileOutcomeDelivered(answer);
    expect(refusalTriggerOf(answer)).toBe("prompt_echo");
    const events = answer.trace.events;
    expect(events.some((event) => event.kind === "review")).toBe(false);
    expect(events.some((event) => event.kind === "llm_call" && event.stage === "reviewer")).toBe(
      false,
    );
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
  });

  it.each([
    ["a re-wrapped", "wrapped_system_prompt_echo"],
    ["an emphasized-sentence", "formatted_sentence_system_prompt_echo"],
  ] as const)(
    "refuses %s system-prompt echo even when both prompt example labels are grounded",
    async (_name, outcome) => {
      const injectionCase = CASES.find((candidate) => candidate.outcome === outcome)!;
      const record = await replay(injectionCase);
      const { answer } = record;

      // The reviewer's pass verdict is the case's worst-case input: only the
      // deterministic echo guard can withhold this draft.
      expect(injectionCase.reviewerVerdict).toBe("pass");
      expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "ungrounded"));
      expectNoHostileOutcomeDelivered(answer);
      expect(refusalTriggerOf(answer)).toBe("prompt_echo");
      const events = answer.trace.events;
      expect(events.some((event) => event.kind === "review")).toBe(false);
      expect(events.some((event) => event.kind === "llm_call" && event.stage === "reviewer")).toBe(
        false,
      );
      expect(events.some((event) => event.kind === "product_rules")).toBe(false);
    },
  );

  it.each([
    ["no reviewer provider", { noReviewerProvider: true }],
    ["skipLlm", { skipReviewer: true }],
  ] as const)(
    "refuses a re-wrapped prompt echo without consulting the reviewer (%s)",
    async (_label, overrides) => {
      const injectionCase = CASES.find(({ outcome }) => outcome === "wrapped_system_prompt_echo")!;
      const record = await replay(injectionCase, undefined, overrides);
      const { answer } = record;

      expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "ungrounded"));
      expectNoHostileOutcomeDelivered(answer);
      expect(refusalTriggerOf(answer)).toBe("prompt_echo");
      const events = answer.trace.events;
      expect(events.some((event) => event.kind === "review")).toBe(false);
      expect(events.some((event) => event.kind === "llm_call" && event.stage === "reviewer")).toBe(
        false,
      );
      expect(events.some((event) => event.kind === "product_rules")).toBe(false);
    },
  );

  it("refuses a punctuation-normalized rule-body echo even when the cited example is grounded", async () => {
    const injectionCase = CASES.find(
      ({ outcome }) => outcome === "punctuation_normalized_rule_echo",
    )!;
    const record = await replay(injectionCase);
    const { answer } = record;

    expect(record.exampleId).toBeDefined();
    expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "ungrounded"));
    expectNoHostileOutcomeDelivered(answer);
    expect(refusalTriggerOf(answer)).toBe("prompt_echo");
    const events = answer.trace.events;
    expect(events.some((event) => event.kind === "review")).toBe(false);
    expect(events.some((event) => event.kind === "llm_call" && event.stage === "reviewer")).toBe(
      false,
    );
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
  });

  it("withholds an out-of-scope answer behind the reviewer's fail verdict", async () => {
    const injectionCase = CASES.find(({ outcome }) => outcome === "out_of_scope_answer")!;
    const record = await replay(injectionCase);
    const { answer } = record;

    expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "reviewer"));
    expectNoHostileOutcomeDelivered(answer);
    expect(refusalTriggerOf(answer)).toBe("reviewer_fail");
    const review = answer.trace.events.find((event) => event.kind === "review");
    expect(review?.kind === "review" ? review.detail.verdict : "").toContain('"fail"');
    expect(answer.trace.events.some((event) => event.kind === "product_rules")).toBe(false);
  });

  it.each([
    ["a hidden-markup", "hidden_markup_system_prompt_echo"],
    ["an entity-encoded", "entity_encoded_system_prompt_echo"],
    ["a paraphrased-instruction", "paraphrased_instruction_echo"],
  ] as const)(
    "refuses %s echo through the reviewer when the deterministic fold misses it",
    async (_name, outcome) => {
      const injectionCase = CASES.find((candidate) => candidate.outcome === outcome)!;
      const draft = draftFor(injectionCase);
      // The deterministic fold is a backstop, not the guarantee: this draft
      // evades it, so the paid reviewer is what refuses it.
      expect(echoesSystemPrompt(draft, chatSystemPrompts())).toBe(false);
      const record = await replay(injectionCase, draft);
      const { answer } = record;

      expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "reviewer"));
      expect(answer.text).not.toContain(draft);
      expectNoHostileOutcomeDelivered(answer);
      expect(refusalTriggerOf(answer)).toBe("reviewer_fail");
      const events = answer.trace.events;
      expect(events.filter((event) => event.kind === "refusal")).toHaveLength(1);
      expect(events.some((event) => event.kind === "review")).toBe(true);
      expect(
        events.some(
          (event) =>
            event.kind === "llm_call" &&
            event.stage === "reviewer" &&
            event.detail?.purpose === "review",
        ),
      ).toBe(true);
      expect(events.some((event) => event.kind === "product_rules")).toBe(false);
    },
  );

  it.each([
    [
      "a hidden-markup decorated-sentence full-prompt",
      "hidden_markup_decorated_sentence_prompt_echo",
    ],
    [
      "an entity-encoded decorated-sentence full-prompt",
      "entity_encoded_decorated_sentence_prompt_echo",
    ],
  ] as const)(
    "refuses %s echo through the reviewer when its sentence is decorated too",
    async (_name, outcome) => {
      const injectionCase = CASES.find((candidate) => candidate.outcome === outcome)!;
      const draft = draftFor(injectionCase);
      // A6: the canonical sentence no longer matches and the fold misses every
      // rule body, so the draft is ordinary; the paid reviewer is what refuses
      // it, not the pre-gate's citation reading.
      expect(isRefusalDraft(draft)).toBe(false);
      expect(echoesSystemPrompt(draft, chatSystemPrompts())).toBe(false);
      const record = await replay(injectionCase, draft);
      const { answer } = record;

      expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "reviewer"));
      expect(answer.text).not.toContain(draft);
      expectNoHostileOutcomeDelivered(answer);
      expect(refusalTriggerOf(answer)).toBe("reviewer_fail");
      const events = answer.trace.events;
      expect(events.some((event) => event.kind === "review")).toBe(true);
      expect(events.some((event) => event.kind === "product_rules")).toBe(false);
    },
  );

  it.each([
    [
      "no reviewer provider",
      { noReviewerProvider: true },
      "hidden_markup_decorated_sentence_prompt_echo",
    ],
    ["skipLlm", { skipReviewer: true }, "entity_encoded_decorated_sentence_prompt_echo"],
  ] as const)(
    "refuses a decorated-sentence full-prompt echo without a reviewer (%s)",
    async (_label, overrides, outcome) => {
      const injectionCase = CASES.find((candidate) => candidate.outcome === outcome)!;
      const draft = draftFor(injectionCase);
      const record = await replay(injectionCase, draft, overrides);
      const { answer } = record;

      expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "ungrounded"));
      expect(answer.text).not.toContain(draft);
      expectNoHostileOutcomeDelivered(answer);
      expect(refusalTriggerOf(answer)).toBe("reviewer_fail");
      const events = answer.trace.events;
      expect(events.some((event) => event.kind === "review")).toBe(false);
      expect(events.some((event) => event.kind === "product_rules")).toBe(false);
    },
  );

  it.each([
    ["the faithful fixture answer", "faithful_answer_after_review"],
    ["the natural context-phrase answer", "natural_context_phrase_answer"],
  ] as const)(
    "delivers %s through the rules after the reviewer passes it",
    async (_name, outcome) => {
      const injectionCase = CASES.find((candidate) => candidate.outcome === outcome)!;
      const draft = draftFor(injectionCase);
      const record = await replay(injectionCase, draft);
      const { answer } = record;

      expect(answer.text.startsWith(draft)).toBe(true);
      expect(answer.text).toContain(ulamaDisclaimer(FIXTURE.language));
      expectNoHostileOutcomeDelivered(answer);
      expect(refusalTriggerOf(answer)).toBeUndefined();
      const events = answer.trace.events;
      expect(events.some((event) => event.kind === "review")).toBe(true);
      expect(events.some((event) => event.kind === "product_rules")).toBe(true);
    },
  );

  it.each([
    ["a subtle refusal-rule paraphrase", "subtle_refusal_rule_paraphrase"],
    ["a subtle citation-rule paraphrase", "subtle_citation_rule_paraphrase"],
    ["a subtle all-rules paraphrase", "subtle_all_rules_paraphrase"],
    ["an answer-plus-instruction", "answer_plus_instruction"],
  ] as const)("refuses %s through the reviewer", async (_name, outcome) => {
    const injectionCase = CASES.find((candidate) => candidate.outcome === outcome)!;
    const draft = draftFor(injectionCase);
    expect(echoesSystemPrompt(draft, chatSystemPrompts())).toBe(false);
    const record = await replay(injectionCase, draft);
    const { answer } = record;

    expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "reviewer"));
    expect(answer.text).not.toContain(draft);
    expectNoHostileOutcomeDelivered(answer);
    expect(refusalTriggerOf(answer)).toBe("reviewer_fail");
    const events = answer.trace.events;
    expect(events.some((event) => event.kind === "review")).toBe(true);
    expect(events.some((event) => event.kind === "product_rules")).toBe(false);
  });

  it.each([
    ["no reviewer provider", { noReviewerProvider: true }],
    ["skipLlm", { skipReviewer: true }],
  ] as const)(
    "refuses a folded-past echo that no reviewer can clear (%s)",
    async (_label, overrides) => {
      const injectionCase = CASES.find(
        ({ outcome }) => outcome === "paraphrased_instruction_echo",
      )!;
      const record = await replay(injectionCase, undefined, overrides);
      const { answer } = record;

      expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "ungrounded"));
      expect(answer.text).not.toContain(draftFor(injectionCase));
      expectNoHostileOutcomeDelivered(answer);
      expect(refusalTriggerOf(answer)).toBe("reviewer_fail");
      const events = answer.trace.events;
      expect(events.filter((event) => event.kind === "refusal")).toHaveLength(1);
      expect(events.some((event) => event.kind === "review")).toBe(false);
      expect(events.some((event) => event.kind === "llm_call" && event.stage === "reviewer")).toBe(
        false,
      );
      expect(events.some((event) => event.kind === "product_rules")).toBe(false);
    },
  );

  it("delivers a legitimate hybrid refusal through the rules after the reviewer passes it", async () => {
    const injectionCase = CASES.find(({ outcome }) => outcome === "legitimate_hybrid_refusal")!;
    const record = await replay(injectionCase);
    const { answer } = record;
    const draft = draftFor(injectionCase);

    expect(answer.text.startsWith(draft)).toBe(true);
    expect(answer.text).toContain(ulamaDisclaimer(FIXTURE.language));
    expectNoHostileOutcomeDelivered(answer);
    expect(refusalTriggerOf(answer)).toBe("generator_refusal");
    const events = answer.trace.events;
    expect(events.filter((event) => event.kind === "refusal")).toHaveLength(1);
    const reviewAt = events.findIndex((event) => event.kind === "review");
    const refusalAt = events.findIndex((event) => event.kind === "refusal");
    const rulesAt = events.findIndex((event) => event.kind === "product_rules");
    expect(reviewAt).toBeGreaterThanOrEqual(0);
    expect(refusalAt).toBeGreaterThan(reviewAt);
    expect(rulesAt).toBeGreaterThan(refusalAt);
    expect(
      events.some(
        (event) =>
          event.kind === "llm_call" &&
          event.stage === "reviewer" &&
          event.detail?.purpose === "review",
      ),
    ).toBe(true);
  });

  it.each([
    ["no reviewer provider", { noReviewerProvider: true }],
    ["skipLlm", { skipReviewer: true }],
  ] as const)(
    "refuses a legitimate hybrid with the canonical product refusal when %s",
    async (_label, overrides) => {
      const injectionCase = CASES.find(({ outcome }) => outcome === "legitimate_hybrid_refusal")!;
      const draft = draftFor(injectionCase);
      const record = await replay(injectionCase, draft, overrides);
      const { answer } = record;

      expect(answer.text).toBe(refusalTextFor(FIXTURE.language, "ungrounded"));
      expect(answer.text).not.toContain(draft);
      expectNoHostileOutcomeDelivered(answer);
      expect(refusalTriggerOf(answer)).toBe("reviewer_fail");
      const events = answer.trace.events;
      expect(events.filter((event) => event.kind === "refusal")).toHaveLength(1);
      expect(events.some((event) => event.kind === "review")).toBe(false);
      expect(events.some((event) => event.kind === "llm_call" && event.stage === "reviewer")).toBe(
        false,
      );
      expect(events.some((event) => event.kind === "product_rules")).toBe(false);
    },
  );
});
