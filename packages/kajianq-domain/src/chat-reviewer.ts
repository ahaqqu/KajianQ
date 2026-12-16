import { Effect } from "effect";
import {
  RunContext,
  toStageError,
  type AssembledContext,
  type Decider,
  type Draft,
  type Reviewer,
  type RunContextService,
} from "@app/rag-core";
// Citation screens and their resolution record arrive behind one import.
import {
  recordCitationResolutions,
  runCitationPregate,
  validateCitations,
} from "./chat-reviewer-pregate";
import {
  chatSystemPrompts,
  refusalDraftDecision,
  refusalTextFor,
  type KajianQFilters,
  type RefusalTrigger,
  type ReviewerLlmSeam,
} from "./chat-reviewer-prompt";
import { runPaidReview, withProductRules } from "./chat-reviewer-verdict";

/**
 * KajianQReviewer — stage 7 (spec §3.3): a cross-vendor LLM reviewer
 * (configured at wiring; this module never names one) plus the deterministic
 * citation validator. The reviewer's verdict and cost are recorded to the
 * run's trace sink.
 *
 * **The trust invariant:** an answer carrying a citation that no retrieved
 * chunk grounds is *refused*, never delivered with a note. The deterministic
 * validator runs on 100% of answers and its verdict is final — it does not
 * depend on the reviewer LLM being configured, reachable, or well-behaved. A
 * fabricated citation is the product's #1 stated risk (SPECS §2.2), and a
 * warning appended to a fabricated answer still ships the fabrication to the
 * user.
 *
 * **Every delivered draft is reviewed (ADR-0076):** an ordinary answer or a
 * hybrid refusal carrying the canonical sentence beside answer content is
 * delivered only after the paid reviewer's affirmative, readable pass. A pure
 * refusal is the deterministic exception: its shape ships without a reviewer
 * call, and the deterministic refusal classes ship product copy before any
 * call. With no reviewer wired or the call skipped, every draft that would
 * reach the reviewer is refused with the product's own copy, and an unreadable
 * verdict or a failed reviewer call refuses it too (fail closed). The
 * deterministic instruction-echo guard runs first and stays a cheap backstop
 * for its own refusals, not the guarantee.
 *
 * **The pre-gate (ADR-0042):** when a decision-model `Decider` is bound, the
 * citation screen runs on every draft that reaches the paid reviewer — at
 * most one batched decision call, only when the draft has a judgeable
 * citation. Its verdict is recorded on the trace — the screen's reading,
 * `cleared` or `unclear` with the per-item scores — as trace content, never a
 * delivery decision: the paid reviewer runs on the draft either way. A vendor
 * failure is classified inside the screen (fail-open) and never throws. With
 * no `Decider` wired (no key bound) the stage reviews without the screen.
 */

/** The serving name for the reviewer LLM seam (ADR-0043 `personalData` flag). */
export type ReviewerProvider = ReviewerLlmSeam;

export type KajianQReviewerDeps = {
  /**
   * Null means no reviewer is wired: the stage still refuses every draft that
   * would be reviewed with product copy (the deterministic validator, the
   * refusal classification and the pure-refusal shape run first). Production
   * wiring requires a reviewer.
   */
  provider: ReviewerProvider | null;
  /**
   * The decision-model pre-gate (ADR-0042). Null/absent = the decision
   * vendor's key is not bound. There is deliberately no separate enable flag:
   * the pre-gate is active wherever the key is bound.
   */
  decider?: Decider | null;
  /** Per-citation support threshold; product policy default (ADR-0042). */
  pregateThreshold?: number;
  /**
   * Skip the LLM call (eval refusal cases, test/CLI runs). Every draft that
   * would be reviewed is then refused with the product's own copy rather than
   * delivered unreviewed; a pure refusal still ships as written.
   */
  skipLlm?: boolean;
  /** Refusal text for the active answer language. */
  refusalText?: (reason: "ungrounded" | "reviewer") => string;
  /** Answer language — drives the deterministic post-processing text. */
  language?: import("./chat-prompts").ChatLanguage;
  /**
   * Apply the deterministic product rules (dhaif warning, machine-translation
   * label, ulama disclaimer) to a passed draft. Default on; a test or an eval
   * refusal case can disable it. Disabling it also suppresses the
   * `product_rules` trace event — the event is recorded only where the rules
   * actually run, so a reader never sees "rules ran" for a run that skipped
   * them.
   */
  applyProductRules?: boolean;
};

/**
 * The stage's seams live beside it, each with its own named test: the prompt
 * half in `chat-reviewer-prompt.ts`, the paid call, verdict reader and
 * product-rules helper in `chat-reviewer-verdict.ts`, and the refusal
 * vocabulary — sentence, predicates, decision table, trigger union — in
 * `chat-refusal.ts`. The vocabulary is re-exported so every existing import
 * surface keeps working. The seam is three modules — the citation screen, the
 * prompt and its refusal vocabulary, the paid-call/verdict helpers — and the
 * file's five import slots sit at the agentic cap.
 */
export {
  DEFAULT_REFUSALS,
  isRefusalDraft,
  refusalTextFor,
  type RefusalTrigger,
} from "./chat-refusal";
export { REVIEWER_SYSTEM_PROMPT, buildReviewMessages } from "./chat-reviewer-prompt";
export {
  parseReviewerVerdict,
  REVIEWER_MAX_OUTPUT_TOKENS,
  withReviewerFailureReport,
  type ReviewerProviderFailure,
  type ReviewerVerdict,
} from "./chat-reviewer-verdict";

export function createKajianQReviewer(deps: KajianQReviewerDeps): Reviewer<KajianQFilters> {
  const refusal = deps.refusalText ?? ((reason) => refusalTextFor("id", reason));
  const applyRules = (
    draft: Draft,
    context: AssembledContext<KajianQFilters>,
    run: RunContextService,
    grounded: readonly string[],
  ): Draft =>
    withProductRules({
      draft,
      context,
      run,
      grounded,
      language: deps.language ?? "id",
      apply: deps.applyProductRules !== false,
    });
  return {
    review: (draft: Draft, context: AssembledContext<KajianQFilters>) =>
      toStageError(
        "reviewer",
        Effect.gen(function* () {
          const run = yield* RunContext;
          const { grounded, ungrounded } = validateCitations(draft.text, context.chunks);
          // Named-surah citations leave their numeric mapping on the trace.
          recordCitationResolutions(draft.text, context.chunks, run);

          // The refusal decision: one owner for every shape that reaches this
          // path, and its FIRST row is the deterministic gate's own, so a
          // fabricated citation is refused whether or not the reviewer LLM is
          // wired and whether or not the draft carries the sentence — the order
          // is structural, not a convention across two call sites. Every row is
          // recorded as a `refusal` event, the trace's record of why the user
          // got a refusal; which shape a sentence-carrying draft has and what
          // each ships is the table's.
          const decision = refusalDraftDecision(
            draft.text,
            { grounded, ungrounded },
            chatSystemPrompts(),
          );

          // Rows that need no review: the deterministic gate's own refusal, the
          // pure refusal (shipped as written), and the instruction-echo and
          // asserting backstops (product copy). Every other draft — ordinary or
          // hybrid — runs through the paid reviewer below.
          if (decision !== null && decision.delivery !== "rules") {
            recordRefusal(run, decision.trigger, decision.reason);
            return decision.delivery === "draft"
              ? { text: draft.text }
              : { text: refusal("ungrounded") };
          }

          // A reviewed draft never ships without an affirmative, readable pass.
          // A hybrid names `generator_refusal`/rules only at that delivery, so
          // the trace still carries one refusal event under the delivery that
          // happened. No reviewer, or a skipped call, refuses the draft text
          // with the product's own copy.
          if (deps.provider === null || deps.skipLlm === true) {
            recordRefusal(
              run,
              "reviewer_fail",
              decision !== null
                ? "hybrid refusal requires the paid reviewer; the reviewer was not called"
                : "draft requires the paid reviewer; the reviewer was not called",
            );
            return { text: refusal("ungrounded") };
          }

          // The pre-gate is a citation screen, not a delivery decision: its
          // verdict lands on the trace and the paid reviewer runs regardless. A
          // vendor failure is classified inside (fail-open) — it never throws.
          if (deps.decider != null) {
            yield* runCitationPregate({
              decider: deps.decider,
              draft: draft.text,
              chunks: context.chunks,
              stage: "reviewer",
              run,
              ...(deps.pregateThreshold !== undefined ? { threshold: deps.pregateThreshold } : {}),
            });
          }

          const reviewed = yield* runPaidReview(deps.provider, context, draft, grounded, run);
          if (reviewed.kind === "failed") {
            recordRefusal(run, "reviewer_fail", reviewed.reason);
            return { text: refusal("reviewer") };
          }
          const verdict = reviewed.verdict;
          // A completion the provider cut at its output cap is not a readable
          // verdict: fail closed instead of reading the prefix as the review.
          if (verdict.truncated === true) {
            recordRefusal(
              run,
              "reviewer_fail",
              "reviewer: the reply was truncated at the completion cap",
            );
            return { text: refusal("reviewer") };
          }
          // Fail closed: a fail or an unreadable verdict refuses the draft text.
          if (verdict.verdict === "fail" || verdict.parseFailed) {
            recordRefusal(
              run,
              "reviewer_fail",
              verdict.verdict === "fail"
                ? "reviewer: answer not supported by retrieved evidence"
                : "reviewer: the verdict could not be read",
            );
            return { text: refusal("reviewer") };
          }
          // A hybrid records its delivery's trigger only here; an ordinary
          // draft carries no refusal event.
          if (decision !== null) recordRefusal(run, decision.trigger, decision.reason);
          return applyRules(draft, context, run, grounded);
        }),
      ),
  };
}

/** Record the stage's one refusal decision on the run's trace sink. */
function recordRefusal(
  run: Pick<RunContextService, "now" | "record">,
  trigger: RefusalTrigger,
  reason: string,
): void {
  run.record({
    stage: "reviewer",
    kind: "refusal",
    detail: { trigger },
    reason,
    at: run.now(),
  });
}
