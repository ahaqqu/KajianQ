import type { ChatLanguage, ChatSystemPrompts } from "./chat-prompts";
import { echoesSystemPrompt } from "./chat-prompt-echo";

/**
 * The refusal vocabulary — one owner for the canonical insufficiency sentence,
 * the pinned floors around it, the predicates that read a draft for it, the
 * decision table and the trace vocabulary that decision records.
 */

/**
 * The default refusal language (the generator's ID/EN insufficiency text).
 * `chat-prompts.ts` imports this to instruct the generator to emit it verbatim —
 * the detector matches these exact strings, so copy and instruction cannot drift.
 */
export const DEFAULT_REFUSALS = {
  id: "tidak menemukan dalil yang memadai",
  en: "could not find adequate evidence",
} as const;

/**
 * The two pinned refusal FLOORS (#285): the product's own frame around the
 * canonical sentence, one per language, split where the sentence sits. They own
 * the frame the exemption below reads and the floor copy the tests render, so a
 * copy edit moves rule and pins together instead of the exemption silently.
 */
export const REFUSAL_FLOORS = {
  id: { head: "Mohon maaf, kami", tail: "untuk pertanyaan ini" },
  en: { head: "Sorry, we", tail: "for this question" },
} as const;

/** The pinned floor text: a language's frame wrapped around its canonical sentence. */
export function refusalFloorText(language: ChatLanguage): string {
  const { head, tail } = REFUSAL_FLOORS[language];
  return `${head} ${DEFAULT_REFUSALS[language]} ${tail}.`;
}

/** The two sentences `chat-prompts.ts` instructs the generator to emit verbatim. */
const CANONICAL_SENTENCES = [DEFAULT_REFUSALS.id, DEFAULT_REFUSALS.en];

/** The refusal text a language resolves to (kept beside the sentence it stands in for). */
export function refusalTextFor(language: ChatLanguage, reason: "ungrounded" | "reviewer"): string {
  if (reason === "reviewer") {
    return language === "en"
      ? "the answer was not supported by the retrieved evidence"
      : "jawaban tidak didukung oleh dalil yang ditemukan";
  }
  return language === "en" ? DEFAULT_REFUSALS.en : DEFAULT_REFUSALS.id;
}

/**
 * True when the canonical insufficiency refusal SENTENCE appears in the draft,
 * in either language (a substring match; `chat-prompts.ts` instructs the
 * generator to emit it verbatim). It is deliberately NOT "this text is a
 * refusal": the sentence can ride a hybrid answer or an asserting draft, and
 * `refusalDraftDecision` owns what each shape earns.
 */
export function isRefusalDraft(text: string): boolean {
  const t = text.toLowerCase();
  return CANONICAL_SENTENCES.some((sentence) => t.includes(sentence));
}

/**
 * What ends a sentence for the refusal-only test: terminal punctuation in either script
 * (`[.!?؟۔]+`), a blank line, a list item's own line. A RUN of marks is ONE such boundary:
 * structure that ships with the draft, a recorded decision pinned in `chat-refusal.test.ts`
 * (review N1 of #452). An intra-paragraph WRAP is not one — the pinned wrapped floor stays
 * ONE sentence — and reading every newline as one once let an unterminated assertion, a list
 * body and an Arabic line keep the exemption (review A1 of #443).
 */
const SENTENCE_BOUNDARIES = /[.!?؟۔]+|\r?\n[ \t]*\r?\n|^[ \t]*(?:[-*•]|\d+[.)])[ \t]+/mu;

/**
 * The residues a segment may carry, from `REFUSAL_FLOORS` (so the rule cannot
 * drift from the floors it reads): a leading or trailing whole-word run of a
 * floor's head or tail, or the frame entire (`"Mohon maaf."` and `"kami …"` are
 * one floor's frame split by a sentence boundary). Ordered runs, not word
 * membership: `"We question this."` uses only the frame's own words and still
 * asserts — the shape review A1 of #452 measured shipping verbatim.
 */
const FRAME_RESIDUES = new Set(
  Object.values(REFUSAL_FLOORS).flatMap(({ head, tail }) => [
    ...frameRuns(head),
    ...frameRuns(tail),
    `${normaliseFrame(head)} ${normaliseFrame(tail)}`,
  ]),
);

/** A frame part or a segment residue, read the one way: folded, separators spaced. */
function normaliseFrame(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?;:،؟۔]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Every leading and trailing whole-word run of one floor part. */
function frameRuns(part: string): string[] {
  const words = normaliseFrame(part).split(" ");
  return words.flatMap((_, at) => [words.slice(0, at + 1).join(" "), words.slice(at).join(" ")]);
}

/**
 * True when one sentence of the draft carries nothing but the canonical
 * sentence and its frame: every canonical occurrence is stripped, and the
 * residue must be one of the floors' own ordered runs. An empty residue passes
 * only when the segment itself carried a canonical occurrence — a symbol-only
 * segment (`"—"`, `"🤲🤲"`) leaves no words either, and neither is the
 * product's frame (review A2 of #452).
 */
function isRefusalSegment(sentence: string): boolean {
  const lower = sentence.toLowerCase();
  const carried = CANONICAL_SENTENCES.some((canonical) => lower.includes(canonical));
  const residue = CANONICAL_SENTENCES.reduce(
    (text, canonical) => text.split(canonical).join(" "),
    lower,
  );
  const normalised = normaliseFrame(residue);
  return normalised === "" ? carried : FRAME_RESIDUES.has(normalised);
}

/**
 * True when the draft is the refusal and no segment carries anything else (#443,
 * #452): it carries the canonical sentence, and every segment beside it is the floor's
 * own frame read in the floor's order — never a claim of the model's. This is the
 * DETERMINISTIC signal the earned-refusal exemption was missing: the decline
 * backstop, symmetric to the reviewer's "declines to answer" case, and the
 * reason a citation-free draft that asserts can no longer pass as a decline.
 *
 * It is a SHAPE test, deliberately not a claim classifier: anything it does not
 * recognise takes the refusal backstop — the product's own refusal, never worse
 * than an assertion nobody vouches for (SPECS §1.5 boundary 2), while decorating
 * an assertion leaves it standing (SPECS §2.2). An assertion inside the
 * refusal's OWN sentence is the floor's own shape, so only the frame's own
 * ordered words separate the claim (`haditsnya`, `sahih`, `namun`) from the
 * frame (#452); both directions are pinned in `chat-refusal.test.ts`. The
 * generator stage rereads exactly the drafts this test admits — a hybrid has
 * answered, and an asserting draft is refused deterministically — so only a pure
 * refusal is a decline a second reading can confirm.
 */
export function isRefusalOnly(text: string): boolean {
  if (!isRefusalDraft(text)) return false;
  const sentences = text
    .split(SENTENCE_BOUNDARIES)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "");
  return sentences.length > 0 && sentences.every(isRefusalSegment);
}

/**
 * The EARNED refusal shape (#439, #443): the canonical sentence in a draft that
 * cites nothing AND declines — the shape that ships verbatim and invents no
 * warning. `citations` is the deterministic validator's partition of the
 * draft's spans (`chat-citation-validator.ts`), so both lists empty is the
 * positive reading of "this draft cites nothing" and `isRefusalOnly` of "this
 * draft declines"; reading `grounded` alone would mean the weaker "no grounded
 * span", which is why `refusalDraftDecision` reads the ungrounded half first.
 *
 * The classification may skip the PAID reviewer (ADR-0009) for the earned shape;
 * it may not skip a rule the spec makes `Always` (SPECS §2.2), so a HYBRID is
 * reviewed by the stage's paid reviewer before it funnels through
 * `withProductRules` (`chat-reviewer-verdict.ts`) — nor the reader's ability to
 * tell a refusal from prose (#443). The shape vocabulary is normative in `CONTEXT.md`.
 */
export function isEarnedRefusal(
  text: string,
  citations: { grounded: readonly string[]; ungrounded: readonly string[] },
): boolean {
  return (
    isRefusalDraft(text) &&
    citations.grounded.length === 0 &&
    citations.ungrounded.length === 0 &&
    isRefusalOnly(text)
  );
}

/**
 * The `refusal` event's machine-readable trigger vocabulary, one home for every
 * value — `content_free_decline` included, the one not a Refusal: the product's
 * canned copy for a route carrying no question. `generator_refusal` records the
 * delivered sentence-carrying shapes that return the draft (a pure refusal, or a
 * hybrid after the paid reviewer passed it) and is recorded only at that
 * delivery. Every other trigger REPLACES the delivered text with product copy —
 * `reviewer_fail` covers a failed or unreadable review or a missing reviewer.
 */
export type RefusalTrigger =
  | "generator_refusal"
  | "ungrounded_citation"
  | "reviewer_fail"
  | "asserting_refusal_draft"
  | "prompt_echo"
  | "content_free_decline";

/**
 * What the refusal path DOES with a draft that reached it, and what its
 * `refusal` event says about it: the stage records `trigger`/`reason` at the
 * delivery and delivers `delivery`, one owner for the decision, trace
 * vocabulary and text. A `rules` delivery runs only after the reviewer passes.
 */
export type RefusalDraftDecision = {
  /**
   * The row's shape, in `CONTEXT.md`'s Refusal vocabulary. Three shapes share the
   * canonical sentence (`pure_refusal`, `hybrid_refusal`, `asserting_refusal`);
   * `ungrounded_citation` is the deterministic gate's own refusal and is read
   * without the sentence — a fabricated citation is refused whether or not the
   * draft also declines.
   */
  shape: "pure_refusal" | "hybrid_refusal" | "asserting_refusal" | "ungrounded_citation";
  /** The `refusal` event's machine-readable trigger (see `RefusalTrigger`). */
  trigger: RefusalTrigger;
  /** The `refusal` event's human-readable reason. */
  reason: string;
  /**
   * What is delivered: the draft's own text (`draft`), the draft through the
   * deterministic rules (`rules`), or the product's own refusal text
   * (`product_refusal` — the caller supplies its copy). Every row records its
   * event; no delivery is "record nothing".
   */
  delivery: "draft" | "rules" | "product_refusal";
};

/**
 * The decision rows. `ungrounded_citation` is the gate's own, first and
 * independent of the sentence; `prompt_echo` is also independent of the
 * sentence. `pure_refusal` ships the draft verbatim; `hybrid_refusal` through the
 * product rules once the paid reviewer passes it (product copy when none is
 * wired or unreadable); `asserting_refusal` and `prompt_echo` deliver product refusal.
 */
export const REFUSAL_DRAFT_DECISIONS = {
  ungrounded_citation: {
    shape: "ungrounded_citation",
    trigger: "ungrounded_citation",
    // The refused labels are appended per draft by `refusalDraftDecision`: the
    // reason names the span that was refused, not the row.
    reason: "citation(s) not present in retrieved context",
    delivery: "product_refusal",
  },
  pure_refusal: {
    shape: "pure_refusal",
    trigger: "generator_refusal",
    reason: "generator emitted the canonical insufficiency refusal",
    delivery: "draft",
  },
  hybrid_refusal: {
    shape: "hybrid_refusal",
    trigger: "generator_refusal",
    reason: "generator emitted the canonical insufficiency refusal",
    delivery: "rules",
  },
  asserting_refusal: {
    shape: "asserting_refusal",
    trigger: "asserting_refusal_draft",
    reason:
      "the draft carries the refusal sentence but asserts content of its own and cites nothing",
    delivery: "product_refusal",
  },
  prompt_echo: {
    shape: "asserting_refusal",
    trigger: "prompt_echo",
    reason: "the draft echoes the generator's system prompt",
    delivery: "product_refusal",
  },
} as const satisfies Record<string, RefusalDraftDecision>;

/**
 * Which row the draft is and what it earns, or `null` when the deterministic
 * gate, the instruction-echo guard and the sentence all have nothing to say
 * (the stage's ordinary path). The stage keeps this as its one refusal
 * decision; the reasoning lives here with the predicates.
 *
 * The ungrounded half of the partition is read FIRST, independently of
 * `isRefusalDraft`, so a fabricated span cannot reach the rules or the reviewer
 * and a MIXED partition cannot take the hybrid row and ship the fabrication.
 * `systemPrompts` is the generator's full prompt set: a draft that reproduces a
 * complete rule body of any language's prompt is an instruction echo and takes
 * the prompt-echo backstop before the sentence is read, so a verbatim or
 * ordinarily formatted echo is refused cheaply on every path, a no-reviewer run
 * included. The fold is a backstop, not the delivery guarantee: a decorated,
 * hidden or paraphrased echo that slips past it is answer content, and the
 * stage sends every other draft through the paid reviewer (or refuses it with
 * product copy when none is wired or the call is skipped).
 */
export function refusalDraftDecision(
  text: string,
  citations: { grounded: readonly string[]; ungrounded: readonly string[] },
  systemPrompts: ChatSystemPrompts,
): RefusalDraftDecision | null {
  if (citations.ungrounded.length > 0) {
    return {
      ...REFUSAL_DRAFT_DECISIONS.ungrounded_citation,
      reason: `${REFUSAL_DRAFT_DECISIONS.ungrounded_citation.reason}: ${citations.ungrounded.join(", ")}`,
    };
  }
  if (echoesSystemPrompt(text, systemPrompts)) return REFUSAL_DRAFT_DECISIONS.prompt_echo;
  if (!isRefusalDraft(text)) return null;
  if (isEarnedRefusal(text, citations)) return REFUSAL_DRAFT_DECISIONS.pure_refusal;
  if (citations.grounded.length > 0) return REFUSAL_DRAFT_DECISIONS.hybrid_refusal;
  return REFUSAL_DRAFT_DECISIONS.asserting_refusal;
}
