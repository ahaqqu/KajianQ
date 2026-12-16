import { Effect } from "effect";
import {
  type Chunk,
  type Decider,
  type DecisionSpec,
  type NoulQuestion,
  type ProviderError,
  type RunContextService,
} from "@app/rag-core";
import type { Stage } from "@app/contracts";
import {
  citationClaimsIn,
  passagesByCitation,
  passagesForCitation,
  type CitedPassage,
} from "./chat-citation-claims";
import { CITATION_CRITERIA, CITATION_INSTRUCTIONS } from "./decision-bench-prompts";

/** The reviewer stage's citation screens and resolution record, re-exported behind one import surface. */
export { validateCitations } from "./chat-citation-validator";
export { recordCitationResolutions } from "./chat-reviewer-resolutions";

/**
 * The reviewer pre-gate (ADR-0042 adoption): one batched decision-model call
 * screens every citation of a draft answer before the paid LLM reviewer runs.
 * It is a **citation screen, not a delivery decision**: its verdict is recorded
 * on the trace as the screen's reading (`cleared` or `unclear`) and the paid
 * reviewer runs on the draft either way. This module is the **reference
 * implementation of the decision-model serving pattern** every later adoption
 * reuses:
 *
 *  1. the serving role's `Decider` is injected (never constructed here — the
 *     vendor is config, ADR-0009/ADR-0022), and its absence means the stage
 *     reviews with no screen;
 *  2. every item is one question in **one** request, keyed by position, with the
 *     state carrying what is being judged;
 *  3. the call's spend lands on the trace as an `llm_call` event and the
 *     verdict as a `decision` event, so the trace total stays the sum of
 *     recorded calls (traceability rule 2);
 *  4. **fail-open**: anything short of an explicit all-items-cleared answer —
 *     a low or out-of-range score, a missing/unreadable answer, a vendor
 *     failure, an item no retrieved passage grounds, or no items at all —
 *     records `unclear` with its reason, never a clear.
 * A citation's item carries the passages it **stands on**, read through the gate's
 * own grounding rule: every address the label declares, each passage with the
 * address it was retrieved under, so the vendor weighs the declared addresses one
 * by one. The question states the same rule at the address level — supported only
 * if every declared address has a passage that supports the claim — because a
 * state the question does not describe is one the model can read as its head
 * alone. A citation whose addresses do not all carry text is unattestable and
 * records `unclear` with its own reason.
 *
 * The trust property it protects: *a citation verdict is not a delivery
 * decision.* The screen's result never withholds a draft from the reviewer and
 * never delivers one without it; the failure it guards against is a malformed
 * or failed response read as a clear.
 *
 * The question wording is the domain pack's (the language-neutral citation
 * question the decision bench scores — ADR-0042), so the engine's `DecisionSpec`
 * stays opaque protocol data.
 */

/** The `decision` trace event's purpose label for this screen. */
export const CITATION_SUPPORT_PURPOSE = "citation_support";

/** Per-citation Noul ≥ this value = supported (ADR-0042); every citation
 * clearing it is what the screen reports as `cleared`. */
export const CITATION_SUPPORT_THRESHOLD = 0.5;

/** One citation the pre-gate will judge: what was claimed, and the text it stands on. */
export type CitationPregateItem = {
  /** The normalized citation label (the item's identity in the request). */
  label: string;
  /** The draft's claim span carrying that citation. */
  claim: string;
  /**
   * The retrieved passages the citation stands on, each with the address it was
   * retrieved under: every address the label declares, in declared order, each
   * address's passages in context order. **Empty means the pre-gate cannot attest
   * the citation as written** — a declared address carries no usable text, never
   * that the claim is supported; {@link unattestedLabels} names such items and the
   * pre-gate records `unclear` for them without a call.
   */
  passages: readonly CitedPassage[];
};

/** The citation screen's verdict: every citation cleared, or at least one did not. */
export type CitationPregateOutcome = { kind: "cleared" } | { kind: "unclear" };

/** The question key for citation position `index` (`c0`, `c1`, …). */
export function citationQuestionKey(index: number): string {
  return `c${index}`;
}

/**
 * A usable Noul answer: finite **and** within the seam's 0..1 range — `5` would
 * otherwise read as support instead of an unusable answer.
 */
export function isNoulScore(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

/**
 * Build the batched decision request for a draft, or `null` when the draft
 * carries no citation-shaped span at all (nothing to judge → no call, no spend).
 *
 * One question per citation position, in draft order, carrying the claim span and
 * the passages it stands on — each named by the address it was retrieved under —
 * so a score can never be attributed to another citation or another address. The
 * passages are the text the citation's own label **stands on**, resolved through
 * the gate's grounding rule.
 */
export function planCitationPregate(input: {
  draft: string;
  chunks: readonly Chunk[];
}): { items: readonly CitationPregateItem[]; spec: DecisionSpec } | null {
  const claims = citationClaimsIn(input.draft);
  if (claims.length === 0) return null;

  const byLabel = passagesByCitation(input.chunks);
  const items: CitationPregateItem[] = [];
  // One question per citation: a repeated mention standing on the same passages
  // is one judgment. The passages are part of the identity because the same
  // address can name different works; those occurrences are judged separately.
  const seen = new Set<string>();
  for (const claim of claims) {
    const passages = passagesForCitation(claim.label, byLabel, input.draft.slice(0, claim.start));
    const key = `${claim.label}\u0000${passages
      .map((passage) => `${passage.address}\u0000${passage.text}`)
      .join("\u0001")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ label: claim.label, claim: claim.claim, passages });
  }

  const questions: Record<string, NoulQuestion> = {};
  items.forEach((_, index) => {
    questions[citationQuestionKey(index)] = {
      type: "noul",
      instructions: CITATION_INSTRUCTIONS,
      criteria: { ...CITATION_CRITERIA },
    };
  });

  return {
    items,
    spec: {
      // The claim spans are the user's answer text: a declared personal-data
      // call (ADR-0043), so the seam can refuse a vendor that forbids it.
      personalData: true,
      state: {
        citations: items.map(({ claim, passages }) => ({ claim, passages })),
      },
      questions,
    },
  };
}

/**
 * The labels of the items the pre-gate cannot attest: no fully grounded passage
 * set, so the screen has nothing to judge the claim against. That is not a low
 * score — it is "nothing to clear against" — and {@link runCitationPregate}
 * records `unclear` on it before calling the vendor, so an incomplete passage
 * set never reaches the vendor as evidence.
 */
export function unattestedLabels(items: readonly CitationPregateItem[]): string[] {
  return items.filter((item) => item.passages.length === 0).map((item) => item.label);
}

/**
 * Run the citation screen for one draft and record its trace events. Never
 * fails: a vendor failure is classified, traced, and recorded `unclear`
 * (fail-open), so the caller's effect channel stays clean. The returned verdict
 * is the screen's own reading; it does not decide whether the reviewer runs.
 */
export function runCitationPregate(input: {
  decider: Decider;
  draft: string;
  chunks: readonly Chunk[];
  /** The stage recording the events (the decision event's `stage`). */
  stage: Stage;
  /** The run's trace sink + clock (the single collection point, ADR-0021). */
  run: Pick<RunContextService, "now" | "record">;
  /** Overridable for tests; the product policy default is the ADR-0042 threshold. */
  threshold?: number;
}): Effect.Effect<CitationPregateOutcome> {
  const threshold = input.threshold ?? CITATION_SUPPORT_THRESHOLD;
  const purpose = CITATION_SUPPORT_PURPOSE;
  const plan = planCitationPregate({ draft: input.draft, chunks: input.chunks });

  // No citation, no judgment: the screen has nothing to check, so it cannot
  // record a clear for the draft. `unclear` with its own reason is the honest
  // reading; the reviewer runs regardless.
  if (plan === null) {
    input.run.record({
      stage: input.stage,
      kind: "decision",
      detail: { purpose, outcome: "unclear", reason: "no_items", threshold, items: [] },
      at: input.run.now(),
    });
    return Effect.succeed({ kind: "unclear" });
  }

  // A citation standing on no fully grounded passage cannot be attested: the
  // vendor would be shown part or none of it, and a score from that request could
  // read as a clear for a draft nothing retrieved supports. Record `unclear`
  // before the call.
  if (unattestedLabels(plan.items).length > 0) {
    input.run.record({
      stage: input.stage,
      kind: "decision",
      detail: {
        purpose,
        outcome: "unclear",
        reason: "no_passage",
        threshold,
        // No call was made; `unattested` names the items with nothing to judge.
        items: plan.items.map((item, index) => ({ index, key: item.label })),
        unattested: unattestedLabels(plan.items),
      },
      at: input.run.now(),
    });
    return Effect.succeed({ kind: "unclear" });
  }

  return Effect.match(input.decider.decide(plan.spec), {
    onSuccess: (result) => {
      // Read every answer through the seam's typed union: a missing answer, a
      // wrong answer type, or a non-finite score is an unusable item, never an
      // implicit pass (the silent failure this module exists to prevent).
      const items = plan.items.map((item, index) => {
        const answer = result.answers[citationQuestionKey(index)];
        const score = answer?.type === "noul" && isNoulScore(answer.noul) ? answer.noul : undefined;
        return {
          index,
          key: item.label,
          ...(score !== undefined ? { score } : {}),
        };
      });
      input.run.record({
        stage: input.stage,
        kind: "llm_call",
        detail: { purpose },
        cost: result.cost,
        at: input.run.now(),
      });
      const unusable = items.some((item) => item.score === undefined);
      const below = items.some((item) => item.score !== undefined && item.score < threshold);
      // A vendor-side doubt (no usable answer) is reported as such; a scored
      // item below the threshold is the content-side doubt. Both are `unclear`.
      const reason = unusable
        ? ("malformed_answer" as const)
        : below
          ? ("below_threshold" as const)
          : undefined;
      input.run.record({
        stage: input.stage,
        kind: "decision",
        detail: {
          purpose,
          outcome: reason === undefined ? "cleared" : "unclear",
          ...(reason !== undefined ? { reason } : {}),
          threshold,
          items,
        },
        at: input.run.now(),
      });
      return reason === undefined ? { kind: "cleared" as const } : { kind: "unclear" as const };
    },
    onFailure: (error: ProviderError) => {
      // An attempt that reached the vendor spent real tokens even though it
      // failed; each one stays on the cost trail (traceability rule 2). The
      // items are listed unscored: the request was built, no judgment came
      // back.
      for (const attempt of error.attemptCosts ?? []) {
        input.run.record({
          stage: input.stage,
          kind: "llm_call",
          detail: { purpose },
          cost: attempt,
          at: input.run.now(),
        });
      }
      input.run.record({
        stage: input.stage,
        kind: "decision",
        detail: {
          purpose,
          outcome: "unclear",
          reason: "vendor_failure",
          threshold,
          items: plan.items.map((item, index) => ({ index, key: item.label })),
        },
        at: input.run.now(),
      });
      return { kind: "unclear" as const };
    },
  });
}
