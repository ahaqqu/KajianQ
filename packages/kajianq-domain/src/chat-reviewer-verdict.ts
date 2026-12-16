import { Effect } from "effect";
import {
  ProviderError,
  type AssembledContext,
  type Draft,
  type RunContextService,
} from "@app/rag-core";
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
 * `verdict` stays `pass` when the reply carried no readable verdict, and
 * `parseFailed` marks that case so the review event records
 * `verdictParseFailed: true` and an operator (or the eval harness) can count
 * indeterminate reviews instead of reading them as genuine passes. The stage
 * fails closed on it: an unreadable verdict refuses the draft text with the
 * reviewer refusal copy, so no draft ships without an affirmative, readable
 * pass.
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
 * The reviewer's completion budget: the reply is one JSON verdict with its
 * reason, so a cap bounds a runaway or long-reason verdict and keeps the call
 * inside the provider's request timeout. A reply cut at the cap still carries
 * its explicit `verdict` signal for the parser.
 */
export const REVIEWER_MAX_OUTPUT_TOKENS = 4096;

/** What one paid reviewer call earned: a parsed verdict, or a call that failed. */
export type PaidReviewResult =
  | { kind: "verdict"; verdict: ReviewerVerdict }
  | { kind: "failed"; reason: string };

/**
 * One paid reviewer call: the draft, the generator's own evidence and the
 * generator instructions as reference go to the configured reviewer, and both
 * the call's cost and its reply land on the run's trace. The stage chooses what
 * the verdict earns; this helper only makes the call and records it, so every
 * reviewer path (ordinary and hybrid) costs and traces the same way.
 *
 * A failed call is not a verdict: the provider error's failed attempts stay on
 * the cost trail, no `review` event is invented (there is no reviewer reply to
 * record and no parse to flag), and the stage refuses the draft text with the
 * product's reviewer refusal copy.
 */
export function runPaidReview(
  provider: ReviewerLlmSeam,
  context: AssembledContext<KajianQFilters>,
  draft: Draft,
  grounded: readonly string[],
  run: Pick<RunContextService, "now" | "record">,
): Effect.Effect<PaidReviewResult> {
  return Effect.gen(function* () {
    const outcome = yield* Effect.match(
      provider.generate({
        turns: buildReviewMessages(context, draft.text),
        personalData: true,
        options: { max_tokens: REVIEWER_MAX_OUTPUT_TOKENS },
      }),
      {
        onSuccess: (reply) => ({ ok: true as const, reply }),
        onFailure: (cause: unknown) => ({ ok: false as const, cause }),
      },
    );
    if (!outcome.ok) {
      recordFailedReviewAttempts(run, outcome.cause);
      return {
        kind: "failed" as const,
        reason: `reviewer: the review call failed${
          outcome.cause instanceof ProviderError ? ` (${outcome.cause.kind})` : ""
        }`,
      };
    }
    const reply = outcome.reply;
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
    return { kind: "verdict" as const, verdict: parsed };
  });
}

/**
 * Record the failed reviewer attempts' estimated spend on the trace, under the
 * runner's label for a vendor-reaching failure (traceability rule 4).
 */
function recordFailedReviewAttempts(
  run: Pick<RunContextService, "now" | "record">,
  cause: unknown,
): void {
  if (!(cause instanceof ProviderError)) return;
  for (const cost of cause.attemptCosts ?? []) {
    run.record({
      stage: "reviewer",
      kind: "llm_call",
      detail: { purpose: "failed-attempt" },
      cost,
      at: run.now(),
    });
  }
}

/**
 * The deterministic product rules (spec §2.2): a passed draft gains the dhaif
 * warning, the machine-translation label, and the ulama disclaimer when the
 * model omitted them.
 *
 * **This is the ONE place the rules run, and therefore the one place the
 * trace records that they did (ADR-0007).** The stage's only rules exit is a
 * draft the paid reviewer affirmatively passed — an ordinary answer or a
 * hybrid — so an exit added later records the event by construction rather than
 * by remembering to.
 *
 * Four shapes do NOT reach here, and none is decorated: a pure refusal (the
 * rule's evidence is the draft's citations, and a refusal cites nothing, so a
 * warning on it would be invented), an asserting refusal draft, an instruction
 * echo, and the gate's own ungrounded-citation refusal — the product's own
 * refusal ships for those. A HYBRID does once the paid reviewer passes it: it
 * answers from the evidence and then declines. A hybrid that is not passed is
 * refused before this point.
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
