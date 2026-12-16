import { Effect } from "effect";
import {
  ProviderError,
  recordFailedAttemptCosts,
  type AssembledContext,
  type Draft,
  type ProviderErrorKind,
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
  /** True when the provider cut the reply at its output cap; the stage refuses it. */
  truncated?: boolean;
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
 * reason, so a cap bounds a runaway completion. The cap sits above the
 * legitimate verdict sizes the product has observed; a reply the provider cuts
 * at it is recognized by its finish reason and refused as unreadable, never
 * recorded as the reviewer's complete verdict.
 */
export const REVIEWER_MAX_OUTPUT_TOKENS = 16_384;

/** The reviewer call's failure, as the ops sink and the refusal reason read it. */
export type ReviewerProviderFailure = {
  kind: ProviderErrorKind | "unknown";
  message: string;
};

/** Cap the provider detail carried into the trace so vendor text cannot bloat a refusal reason. */
const FAILURE_DETAIL_MAX_CHARS = 300;

function boundedMessage(message: string): string {
  return message.length > FAILURE_DETAIL_MAX_CHARS
    ? `${message.slice(0, FAILURE_DETAIL_MAX_CHARS)}…`
    : message;
}

/** Read a failed reviewer call's typed kind and bounded message from its cause. */
export function describeReviewerFailure(cause: unknown): ReviewerProviderFailure {
  if (cause instanceof ProviderError) {
    return { kind: cause.kind, message: boundedMessage(cause.message) };
  }
  return {
    kind: "unknown",
    message: boundedMessage(cause instanceof Error ? cause.message : String(cause)),
  };
}

/** The provider's finish reasons that mean the completion was cut at its output cap. */
function isTruncatedFinish(reason: string | undefined): boolean {
  return reason === "length" || reason === "max_tokens";
}

/**
 * Decorate the reviewer seam so a failed call reaches the ops sink before the
 * stage turns it into the product refusal. A throwing reporter is swallowed:
 * ops reporting must never mask the provider's own failure.
 */
export function withReviewerFailureReport(
  provider: ReviewerLlmSeam,
  report: (failure: ReviewerProviderFailure) => void,
): ReviewerLlmSeam {
  return {
    generate: (spec) =>
      provider.generate(spec).pipe(
        Effect.tapError((cause: unknown) =>
          Effect.sync(() => {
            try {
              report(describeReviewerFailure(cause));
            } catch {
              // The reporter is side-channel: the call's own failure still propagates.
            }
          }),
        ),
      ),
  };
}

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
      recordFailedAttemptCosts(run, "reviewer", outcome.cause);
      const failure = describeReviewerFailure(outcome.cause);
      return {
        kind: "failed" as const,
        reason: `reviewer: the review call failed (${failure.kind}): ${failure.message}`,
      };
    }
    const reply = outcome.reply;
    const truncated = isTruncatedFinish(reply.finishReason);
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
        // The reviewer's reply. A provider-cut reply is marked `truncated` and
        // the stage refuses it: a prefix is never recorded as the complete reply.
        verdict: reply.text,
        // The deterministic gate's pass case is provenance too.
        grounded: [...grounded],
        // An unreadable verdict is recorded as such — an operator (or the eval
        // harness) can tell "reviewer passed" from "reviewer output was
        // unusable" without reading the raw text.
        ...(parsed.parseFailed ? { verdictParseFailed: true } : {}),
        ...(truncated ? { truncated: true } : {}),
      },
      at: run.now(),
    });
    return {
      kind: "verdict" as const,
      verdict: { ...parsed, ...(truncated ? { truncated: true } : {}) },
    };
  });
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
