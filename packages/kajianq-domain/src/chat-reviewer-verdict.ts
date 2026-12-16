import { Effect } from "effect";
import type { AssembledContext, Draft, RunContextService } from "@app/rag-core";
import { applyProductRules } from "./chat-postprocess";
import {
  buildReviewMessages,
  type ChatLanguage,
  type KajianQFilters,
  type ReviewerLlmSeam,
} from "./chat-reviewer-prompt";

/**
 * The reviewer stage's paid call, verdict reader and product-rules helper,
 * split out of `chat-reviewer.ts` so the stage holds only its routing decisions
 * and stays inside the agentic file limits. Both helpers record their own trace
 * events through the run's sink — the stage never hand-assembles a trace
 * (ADR-0021).
 */

/**
 * The reviewer LLM's parsed verdict, with the distinction the trace needs.
 *
 * `verdict` stays `pass` when the reply carried no readable verdict — the
 * deterministic citation validator already ran and its verdict was final, and
 * failing closed on an ordinary draft would turn a vendor rate-limit message or
 * a truncated envelope into a user-visible refusal. But `parseFailed` marks that
 * case, so the review event records `verdictParseFailed: true` and an operator
 * (or the eval harness) can count indeterminate reviews instead of reading them
 * as genuine passes. The caller decides what an indeterminate review earns for
 * a draft whose shape needs an affirmative pass.
 */
export type ReviewerVerdict = {
  verdict: "pass" | "fail";
  /** True when no explicit `pass`/`fail` signal could be read from the reply. */
  parseFailed: boolean;
};

export function parseReviewerVerdict(text: string): ReviewerVerdict {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1)) as { verdict?: unknown };
      if (parsed.verdict === "fail") return { verdict: "fail", parseFailed: false };
      if (parsed.verdict === "pass") return { verdict: "pass", parseFailed: false };
    } catch {
      // fall through to the raw-text scan
    }
  }
  if (/"verdict"\s*:\s*"fail"/.test(text)) return { verdict: "fail", parseFailed: false };
  if (/"verdict"\s*:\s*"pass"/.test(text)) return { verdict: "pass", parseFailed: false };
  // No readable verdict: not a pass we can attest to — an indeterminate one.
  return { verdict: "pass", parseFailed: true };
}

/**
 * One paid reviewer call: the draft and the generator's own evidence go to the
 * configured reviewer, and both the call's cost and the complete reply land on
 * the run's trace. The stage chooses what the verdict earns; this helper only
 * makes the call and records it, so every reviewer path (ordinary and hybrid)
 * costs and traces the same way.
 */
export function runPaidReview(
  provider: ReviewerLlmSeam,
  context: AssembledContext<KajianQFilters>,
  draft: Draft,
  grounded: readonly string[],
  run: Pick<RunContextService, "now" | "record">,
): Effect.Effect<ReviewerVerdict, { cause: unknown }> {
  return Effect.gen(function* () {
    const reply = yield* provider
      .generate({ turns: buildReviewMessages(context, draft.text), personalData: true })
      .pipe(Effect.mapError((cause: unknown) => ({ cause })));
    run.record({
      stage: "reviewer",
      kind: "llm_call",
      detail: { purpose: "review" },
      cost: reply.cost,
      at: run.now(),
    });
    const parsed = parseReviewerVerdict(reply.text);
    run.record({
      stage: "reviewer",
      kind: "review",
      detail: {
        // The reviewer's COMPLETE reply, never a truncated prefix: an operator
        // needs the whole rejection reason to judge whether a refusal was
        // correct.
        verdict: reply.text,
        // The deterministic gate's pass case is provenance too.
        grounded: [...grounded],
        // An unreadable verdict is recorded as such — an operator (or the eval
        // harness) can tell "reviewer passed" from "reviewer output was
        // unusable" without reading the raw text.
        ...(parsed.parseFailed ? { verdictParseFailed: true } : {}),
      },
      at: run.now(),
    });
    return parsed;
  });
}

/**
 * The deterministic product rules (spec §2.2): a passed draft gains the dhaif
 * warning, the machine-translation label, and the ulama disclaimer when the
 * model omitted them.
 *
 * **This is the ONE place the rules run, and therefore the one place the
 * trace records that they did (ADR-0007).** Every "rules apply" exit funnels
 * through here — the hybrid-refusal exit on a reviewer pass, no-provider or
 * `skipLlm` for an ordinary draft, the ADR-0042 pre-gate skip, and a
 * reviewer-passed draft — so an exit added later records the event by
 * construction rather than by remembering to. The pre-gate skip is why a
 * dedicated event exists instead of a field on `review`: it records no `review`
 * event at all, so a rule running there would otherwise be invisible.
 *
 * Three shapes do NOT reach here, and none is decorated: a pure refusal (the
 * rule's evidence is the draft's citations, and a refusal cites nothing, so a
 * warning on it would be invented), an asserting refusal draft, and the gate's
 * own ungrounded-citation refusal — the product's own refusal ships for those.
 * A HYBRID does once the paid reviewer passes it: it answers from the evidence
 * and then declines. A hybrid that is not passed is refused before this point.
 *
 * The recording is keyed on `apply` (the same condition that gates the call),
 * so the event means "the rules ran", never "the stage passed". The returned
 * draft stays the single source of truth for the delivered text; `applied`
 * names only which rules changed it, and an empty list is the honest record of
 * "ran, changed nothing" — it does not separate "no rule had a trigger" from "a
 * trigger matched and the rule was already satisfied".
 */
export function withProductRules(input: {
  draft: Draft;
  context: AssembledContext<KajianQFilters>;
  run: Pick<RunContextService, "now" | "record">;
  grounded: readonly string[];
  language: ChatLanguage;
  apply: boolean;
}): Draft {
  if (!input.apply) return input.draft;
  // The rules read the deterministic gate's own grounded labels, computed once
  // at the top of this stage: the rule's evidence set and the `grounded` list
  // the trace records are one value, never two calls that happen to agree.
  const result = applyProductRules(input.draft, input.context, input.language, input.grounded);
  input.run.record({
    stage: "reviewer",
    kind: "product_rules",
    detail: { applied: [...result.applied] },
    at: input.run.now(),
  });
  return result.draft;
}
