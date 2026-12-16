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
 * **The pre-gate (ADR-0042):** when a decision-model `Decider` is bound, one
 * batched decision call screens every citation before the paid LLM reviewer.
 * All citations cleared → the draft is reviewed-clean and the paid reviewer is
 * skipped; anything else (a low score, an unusable answer, a vendor failure,
 * or a draft with no citation to judge at all) escalates to the full LLM
 * reviewer. The pre-gate can only ever *remove* spend on an answer the cheap
 * judge affirmatively cleared; it never gates quality alone. With no `Decider`
 * wired (no key bound) the paid reviewer runs unconditionally.
 *
 * **A hybrid refusal is reviewed before it ships:** its text carries an answer
 * beside the canonical sentence, so it is answer content and not a decline the
 * deterministic path may return. The pre-gate judges citation support, not
 * instruction text, so it does not screen this shape; a wired reviewer reviews
 * it like any other draft (pass delivers it through the Always rules, fail or
 * an unreadable verdict ships the reviewer refusal), and a run with no reviewer
 * or a skipped one refuses it with the product's own copy. The deterministic
 * echo guard remains a cheap backstop for prompt echoes. Instruction text that
 * slips past it is reviewed when the draft reaches the reviewer; a hybrid never
 * reaches the rules without that review and is refused when no reviewer is
 * available, while an ordinary draft keeps the existing pre-gate/no-provider
 * routing.
 */

/** The serving name for the reviewer LLM seam (ADR-0043 `personalData` flag). */
export type ReviewerProvider = ReviewerLlmSeam;

export type KajianQReviewerDeps = {
  /** Null disables the LLM cross-check (deterministic validator still runs). */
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
   * Skip the LLM call (refusal cases, cost-capped runs). A hybrid refusal is
   * then refused with the product's own copy rather than delivered unreviewed.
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
 * surface keeps working and this file holds ONE import statement for its
 * reviewer seam, being at the agentic 5-import cap.
 */
export {
  DEFAULT_REFUSALS,
  isRefusalDraft,
  refusalTextFor,
  type RefusalTrigger,
} from "./chat-refusal";
export { REVIEWER_SYSTEM_PROMPT, buildReviewMessages } from "./chat-reviewer-prompt";
export { parseReviewerVerdict, type ReviewerVerdict } from "./chat-reviewer-verdict";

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

          if (decision !== null && decision.shape === "hybrid_refusal") {
            // The hybrid is never recorded as a generator refusal up front: the
            // trace carries exactly one refusal event, and only the delivery
            // that actually happens may record its trigger. The pre-gate is
            // deliberately not consulted — it judges citation support, not
            // instruction text.
            if (deps.provider === null || deps.skipLlm === true) {
              recordRefusal(
                run,
                "reviewer_fail",
                "hybrid refusal requires the paid reviewer; the reviewer was not called",
              );
              return { text: refusal("ungrounded") };
            }
            const verdict = yield* runPaidReview(deps.provider, context, draft, grounded, run);
            if (verdict.verdict === "fail" || verdict.parseFailed) {
              recordRefusal(
                run,
                "reviewer_fail",
                verdict.verdict === "fail"
                  ? "reviewer: answer not supported by retrieved evidence"
                  : "reviewer: the verdict could not be read for a hybrid refusal",
              );
              return { text: refusal("reviewer") };
            }
            recordRefusal(run, "generator_refusal", decision.reason);
            return applyRules(draft, context, run, grounded);
          }

          if (decision !== null) {
            recordRefusal(run, decision.trigger, decision.reason);
            // Exhaustive on purpose: a new delivery must fail the typecheck here.
            switch (decision.delivery) {
              case "rules":
                return applyRules(draft, context, run, grounded);
              case "draft":
                return { text: draft.text };
              case "product_refusal":
                return { text: refusal("ungrounded") };
              default:
                return assertNeverDelivery(decision.delivery);
            }
          }

          if (deps.provider === null || deps.skipLlm === true) {
            return applyRules(draft, context, run, grounded);
          }

          // The pre-gate sits between the free deterministic validator and the
          // paid reviewer: exactly one batched decision call, and only a full
          // clear skips the reviewer. A vendor failure is classified inside
          // (fail-open) — it never throws out of here.
          if (deps.decider != null) {
            const pregate = yield* runCitationPregate({
              decider: deps.decider,
              draft: draft.text,
              chunks: context.chunks,
              stage: "reviewer",
              run,
              ...(deps.pregateThreshold !== undefined ? { threshold: deps.pregateThreshold } : {}),
            });
            if (pregate.kind === "skip") {
              return applyRules(draft, context, run, grounded);
            }
          }

          const verdict = yield* runPaidReview(deps.provider, context, draft, grounded, run);
          // The paid cross-vendor verdict gates an ordinary draft: a `fail`
          // ships the reviewer refusal copy, an unreadable reply is delivered
          // and marked on the review event (`parseFailed`).
          if (verdict.verdict === "fail") {
            recordRefusal(
              run,
              "reviewer_fail",
              "reviewer: answer not supported by retrieved evidence",
            );
            return { text: refusal("reviewer") };
          }
          return applyRules(draft, context, run, grounded);
        }),
      ),
  };
}

/** A delivery with no branch here is a compile error, never a fall-through. */
function assertNeverDelivery(delivery: never): never {
  throw new Error(`unhandled refusal delivery: ${String(delivery)}`);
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
