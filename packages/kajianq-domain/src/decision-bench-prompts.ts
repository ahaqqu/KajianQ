import { createHash } from "node:crypto";
import type { CitationCase, DecisionBenchPrompts, RelevanceCase, RerankCase } from "@app/contracts";
import { DECISION_SYSTEM_PROMPT } from "@app/infra";

/**
 * Decision-bench prompt templates (ADR-0042): the per-task question wording
 * for the multilingual decision-model gate. Like the expansion micro-task's
 * prompts, these live in the domain pack — the eval engine receives them as
 * opaque template functions (thermo A1 discipline; the type is duplicated
 * here because the dependency direction is eval → domain, never the reverse).
 * The wording is deliberately language-neutral: the state carries the
 * passage in its own language, and judging "does this passage answer this
 * question" must not need the instructions translated per language — that
 * is itself part of what the gate measures.
 */

export const RELEVANCE_INSTRUCTIONS = "Does the passage answer the question?";

export const RELEVANCE_CRITERIA = {
  true: "The passage directly addresses or answers the question",
  false: "The passage is unrelated or does not answer the question",
} as const;

export const RERANK_INSTRUCTIONS =
  "Which candidate passage best answers the question? Pick exactly one candidate.";

export const CITATION_INSTRUCTIONS =
  "Does every address the citation declares have at least one passage that genuinely supports the claim, as stated? A citation may stand on several addresses, each with one or more passages, each passage carrying the address it was retrieved under, and it is supported only if every declared address has a passage that supports the claim.";

export const CITATION_CRITERIA = {
  true: "Every declared address has at least one passage that states what the claim says it states; the address names where the text was retrieved from and is not itself evidence",
  false:
    "At least one declared address has no passage that states or supports the claim, so the citation is not fully supported",
} as const;

/** The shared prompt-template shape (contracts owns it — B5). */
export const DECISION_BENCH_PROMPTS: DecisionBenchPrompts = {
  relevance: {
    instructions: (_c: RelevanceCase) => RELEVANCE_INSTRUCTIONS,
    criteria: { ...RELEVANCE_CRITERIA },
  },
  rerank: {
    instructions: (_c: RerankCase) => RERANK_INSTRUCTIONS,
    criteria: (_c: RerankCase) => ({}),
  },
  citation: {
    instructions: (_c: CitationCase) => CITATION_INSTRUCTIONS,
    criteria: { ...CITATION_CRITERIA },
  },
};

/**
 * The canonical wording this fixture's bench runs measure, serialized for
 * pinning: a run file's `promptsSha256` is the sha256 of this string, so a
 * wording change after a run is visible per run without re-sealing the
 * case data. Changing any RELEVANCE/RERANK/CITATION constant changes this
 * identity, and every run measured before the change keeps its own pin.
 */
export const DECISION_BENCH_PROMPTS_IDENTITY = JSON.stringify({
  relevance: { instructions: RELEVANCE_INSTRUCTIONS, criteria: RELEVANCE_CRITERIA },
  rerank: { instructions: RERANK_INSTRUCTIONS },
  citation: { instructions: CITATION_INSTRUCTIONS, criteria: CITATION_CRITERIA },
});

/**
 * The pin a bench run carries for this wording: `sha256:<hex>` of the identity
 * string. The eval store writes it into every run file, and the serving posture
 * compares it with the pin a role declares, so a committed adoption cannot
 * outlive the wording it was measured on.
 */
export function decisionBenchPromptsPin(identity: string): string {
  return `sha256:${createHash("sha256").update(Buffer.from(identity, "utf8")).digest("hex")}`;
}

/**
 * The full wording a decision-bench run pins: the case wording plus the
 * transport's system prompt, both vendor-facing. It is the one composition of
 * that shape — the run writer and the serving posture both go through
 * {@link decisionBenchRunPin}, so the pin they compare is the pin a run wrote.
 */
export function decisionBenchPromptsIdentity(
  casesIdentity: string,
  transportPrompt: string,
): string {
  return JSON.stringify({ cases: casesIdentity, transport: transportPrompt });
}

/**
 * The pin of the wording now shipping: what a re-derived run writes and what a
 * serving role's declared pin must equal for `committed`. A wording or
 * transport change moves it, so the posture reports provisional until a run
 * measured the new wording.
 */
export function decisionBenchRunPin(): string {
  return decisionBenchPromptsPin(
    decisionBenchPromptsIdentity(DECISION_BENCH_PROMPTS_IDENTITY, DECISION_SYSTEM_PROMPT),
  );
}
