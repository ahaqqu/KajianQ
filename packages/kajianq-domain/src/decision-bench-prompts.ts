import { createHash } from "node:crypto";
import type { CitationCase, DecisionBenchPrompts, RelevanceCase, RerankCase } from "@app/contracts";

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
  "Does every passage listed for the citation genuinely support the claim, as stated? A citation may stand on several passages, each carrying the address it was retrieved under, and it is supported only if every one of them supports the claim.";

export const CITATION_CRITERIA = {
  true: "Every listed passage states what the claim says it states; the address names where the text was retrieved from and is not itself evidence",
  false:
    "At least one listed passage does not state or support the claim, so the citation is not fully supported",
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
