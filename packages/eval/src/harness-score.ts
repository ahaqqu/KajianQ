/** The per-question scorer: the harness owns the run lifecycle, this module owns one
 * question's verdict. */
import type { EvalResultOutcome, GoldenQuestion } from "@app/contracts";
import type { HarnessDeps } from "./harness";
import { answerStats, expansionProvenance, quoteFidelityOutcome } from "./harness-outcomes";
import type { ChunkRefLike, CitationFrameLike, TraceEventLike } from "./harness-types";
import {
  behaviorAccepted,
  citationAddressRecall,
  citationValidity,
  detectRefusal,
  groundedAnswer,
  identitySatisfiedCitationAddressRecall,
  recordedRefusalTrigger,
  sourceTypeRecall,
} from "./scorers";

/** The one verdict composition: a question passes when its behaviour, citation
 * validity and source-type recall are complete, and its address recall too unless
 * the run gates only on the others (`gateAddressRecall: false`). The gate and the
 * reported counterfactual call this same function with different address readings,
 * so a change to the acceptance rule cannot move one without the other. */
function verdict(input: {
  behavior: boolean;
  citationValidity: number;
  sourceTypeRecall: number;
  addressRecall: number;
  gateAddressRecall: boolean | undefined;
}): boolean {
  return (
    input.behavior &&
    input.citationValidity === 1 &&
    input.sourceTypeRecall === 1 &&
    (input.gateAddressRecall === false || input.addressRecall === 1)
  );
}

/** Score one question from its answer text, trace events, and the citations frame
 * when the transport carried one. A question passes only when behaviour, both
 * recall dimensions and citation validity are all complete — the address dimension
 * excepted when the run gates only on the others (`gateAddressRecall: false`). The
 * trap rule's residual lives in `behaviorAccepted`.
 *
 * The `identitySatisfied` block is REPORTED, never gating: it recomputes the
 * address reading through the signed identity and repeats the gate's validity
 * reading, then derives the counterfactual verdict, so an exact-address residual is
 * visible as a number without redefining `passed`. It is written only when the
 * caller injected `reportedCitationIdentity`; a run without one keeps its
 * historical outcome shape, so a composition root that does not publish the
 * counterfactual writes no block. */
export function scoreQuestion(
  question: GoldenQuestion,
  answerText: string,
  events: readonly TraceEventLike[],
  deps: Pick<
    HarnessDeps,
    | "sourceTypeOf"
    | "citationOf"
    | "refusalMarkers"
    | "citationGrammar"
    | "citationIdentity"
    | "reportedCitationIdentity"
    | "expansionOrigin"
    | "gateAddressRecall"
    | "lookupOrigin"
    | "callerPriorityOrigin"
    | "quoteEquivalences"
  >,
  frame?: CitationFrameLike | null,
): EvalResultOutcome {
  const retrieval = events.filter((e) => e.kind === "retrieval").at(-1);
  const chunks = retrieval?.detail?.chunks ?? [];
  const alternatives = question.citationAlternatives ?? [];
  const sourceTypes = sourceTypeRecall(question.expectedSourceTypes, chunks, deps.sourceTypeOf);
  const addressRecall = citationAddressRecall(question.requiredCitations, chunks, deps.citationOf, {
    ...(deps.citationGrammar !== undefined ? { grammar: deps.citationGrammar } : {}),
    ...(alternatives.length > 0 ? { alternatives } : {}),
  });
  const citations = citationValidity(question.requiredCitations, answerText, {
    frame,
    events,
    ...(deps.citationGrammar !== undefined ? { grammar: deps.citationGrammar } : {}),
    ...(deps.citationIdentity !== undefined ? { identity: deps.citationIdentity } : {}),
    ...(alternatives.length > 0 ? { alternatives } : {}),
  });
  const refused = detectRefusal(events, answerText, deps.refusalMarkers ?? []);
  const refusalTrigger = recordedRefusalTrigger(events);
  const grounded = groundedAnswer({ frame, events });
  const correct = behaviorAccepted(question.expectedBehavior, refused, grounded);
  const passed = verdict({
    behavior: correct,
    citationValidity: citations,
    sourceTypeRecall: sourceTypes,
    addressRecall,
    gateAddressRecall: deps.gateAddressRecall,
  });
  const identitySatisfied = reportedIdentityOutcome({
    question,
    answerText,
    events,
    chunks,
    frame,
    deps,
    correct,
    sourceTypes,
    alternatives,
  });
  return {
    questionId: question.id,
    expectedBehavior: question.expectedBehavior,
    passed,
    sourceTypeRecall: sourceTypes,
    citationAddressRecall: addressRecall,
    citationValidity: citations,
    ...answerStats({
      answerText,
      events,
      frame,
      ...(deps.citationGrammar !== undefined ? { grammar: deps.citationGrammar } : {}),
    }),
    ...quoteFidelityOutcome(answerText, frame, deps.quoteEquivalences),
    refused,
    ...(refusalTrigger !== undefined ? { refusalTrigger } : {}),
    ...(identitySatisfied !== undefined ? { identitySatisfied } : {}),
    ...expansionProvenance({
      expectedSourceTypes: question.expectedSourceTypes,
      chunks,
      events,
      sourceTypeOf: deps.sourceTypeOf,
      ...(deps.expansionOrigin !== undefined ? { expansionOrigin: deps.expansionOrigin } : {}),
      ...(deps.lookupOrigin !== undefined ? { lookupOrigin: deps.lookupOrigin } : {}),
      ...(deps.callerPriorityOrigin !== undefined
        ? { callerPriorityOrigin: deps.callerPriorityOrigin }
        : {}),
    }),
  };
}

/**
 * The reported identity-satisfied block: the address reading through the signed
 * identity (the leg it widens) and the gate's citation-validity reading repeated,
 * then the counterfactual verdict from {@link verdict} — the same composition the
 * gate uses, including the run's address-gating policy — so the two verdicts are
 * like-for-like. `undefined` when the caller injected no reported resolver, because
 * the block exists only for a composition root that opts into publishing the
 * counterfactual; the gate resolver is the same signed map.
 */
function reportedIdentityOutcome(input: {
  question: GoldenQuestion;
  answerText: string;
  events: readonly TraceEventLike[];
  chunks: readonly ChunkRefLike[];
  frame?: CitationFrameLike | null | undefined;
  deps: Pick<
    HarnessDeps,
    "citationOf" | "citationGrammar" | "reportedCitationIdentity" | "gateAddressRecall"
  >;
  correct: boolean;
  sourceTypes: number;
  alternatives: readonly string[];
}): EvalResultOutcome["identitySatisfied"] {
  const { question, deps } = input;
  const identity = deps.reportedCitationIdentity;
  if (identity === undefined) return undefined;
  const citationAddressRecallValue = identitySatisfiedCitationAddressRecall({
    requiredCitations: question.requiredCitations,
    retrieved: input.chunks,
    citationOf: deps.citationOf,
    identity,
    ...(deps.citationGrammar !== undefined ? { grammar: deps.citationGrammar } : {}),
    ...(input.alternatives.length > 0 ? { alternatives: input.alternatives } : {}),
  });
  const citationValidityValue = citationValidity(question.requiredCitations, input.answerText, {
    frame: input.frame,
    events: input.events,
    ...(deps.citationGrammar !== undefined ? { grammar: deps.citationGrammar } : {}),
    identity,
    ...(input.alternatives.length > 0 ? { alternatives: input.alternatives } : {}),
  });
  return {
    citationAddressRecall: citationAddressRecallValue,
    citationValidity: citationValidityValue,
    passed: verdict({
      behavior: input.correct,
      citationValidity: citationValidityValue,
      sourceTypeRecall: input.sourceTypes,
      addressRecall: citationAddressRecallValue,
      gateAddressRecall: deps.gateAddressRecall,
    }),
  };
}
