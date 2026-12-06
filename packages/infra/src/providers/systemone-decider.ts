import { Effect } from "effect";
import {
  type DecisionAnswer,
  type DecisionQuestion,
  type DecisionSpec,
  type Decider,
  ProviderError,
} from "@app/rag-core";
import {
  computeCost,
  errorKindForStatus,
  estimateTokens,
  withAttemptCost,
  type FetchLike,
} from "./chat-wire";
import type { ModelConfig, VendorConfig } from "./provider-config";
import { toDecisionAnswer } from "./decision-schema";

/**
 * The System One decision adapter (ADR-0042, ADR-0070): one protocol implementation
 * for vendors that answer the seam's question primitives natively over a state. The
 * wire's three question types are the seam's own — a yes/no probability, a choice over
 * a rubric keyed by option id, and a probability-weighted score over ordered levels —
 * so the question objects pass through with only the two shape differences the wire
 * states: a score rubric is an ordered array of `{id, instruction}` rows rather than
 * bare labels, and the state is one string rather than the seam's text-or-JSON union.
 *
 * Answers come back typed and go through the same validator the chat adapter uses: an
 * answer that arrives malformed, out of range, or off the option set fails the call,
 * never a coerced read. Vendor identity is config data — endpoint, model id and prices
 * arrive from the catalog; `fetch` is injectable so tests drive the wire without a
 * network. The wire bills input tokens only (the row prices `out: 0`), so cost is
 * metered from the response's `usage` input count, and a vendor-reaching failure
 * carries its estimated input spend on `attemptCosts` (traceability rule 4).
 */

export type SystemOneDeciderOptions = {
  vendor: VendorConfig;
  modelId: string;
  model: ModelConfig;
  apiKey: string;
  fetchImpl?: FetchLike;
  /** Request timeout; the caller treats timeouts as transport errors. */
  timeoutMs?: number;
};

/** The wire shape of a System One reply (the subset the seam consumes). */
type SystemOneResponse = {
  model?: string;
  answers?: Record<string, Record<string, unknown>>;
  usage?: { input_tokens?: number; output_tokens?: number };
};

/** The wire question shape: the seam's type, a rubric and one instruction. */
type WireQuestion = {
  type: "noul" | "choice" | "score";
  instructions: string;
  criteria?: Record<string, string> | { id: string; instruction: string }[];
};

/** One seam question as the wire states it. A score rubric is the one shape the wire
 * orders as rows; the option is the level's position, so the reply's probabilities
 * arrive keyed by the same index the validator checks. */
function wireQuestion(question: DecisionQuestion): WireQuestion {
  switch (question.type) {
    case "noul":
      return { type: "noul", instructions: question.instructions };
    case "choice":
      return {
        type: "choice",
        instructions: question.instructions,
        criteria: Object.fromEntries(
          Object.entries(question.criteria).map(([id, label]) => [id, label ?? id]),
        ),
      };
    case "score":
      return {
        type: "score",
        instructions: question.instructions,
        criteria: question.criteria.map((instruction, index) => ({
          id: String(index),
          instruction,
        })),
      };
  }
}

/** The state as one string: the wire takes text, so a JSON state is serialised rather
 * than dropped — the vendor answers over the same bytes the seam was given. */
function wireState(state: DecisionSpec["state"]): string {
  return typeof state === "string" ? state : JSON.stringify(state);
}

export function createSystemOneDecider(opts: SystemOneDeciderOptions): Decider {
  const { vendor, modelId, model, apiKey } = opts;
  const doFetch = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutMs = opts.timeoutMs ?? 60_000;
  if (!model.capabilities.includes("decide")) {
    throw new ProviderError({
      kind: "bad_request",
      message: `model ${modelId} does not support decide`,
    });
  }

  const headers = {
    "content-type": "application/json",
    authorization: `Bearer ${apiKey}`,
  };

  /** Estimated input cost of a vendor-reaching failed attempt (C2, ADR-0022). */
  const attemptCost = (startedAt: number, promptChars: number) =>
    computeCost(
      modelId,
      model.priceMicroUsdPerMTok,
      estimateTokens(promptChars),
      0,
      Date.now() - startedAt,
      true,
    );

  const toProviderError = (cause: unknown): ProviderError =>
    cause instanceof ProviderError
      ? cause
      : new ProviderError({
          kind: "transport",
          message: `request to ${vendor.baseUrl} failed: ${String(cause)}`,
        });

  async function decideWire(spec: DecisionSpec): Promise<{
    answers: Record<string, DecisionAnswer>;
    cost: ReturnType<typeof computeCost>;
  }> {
    const started = Date.now();
    const state = wireState(spec.state);
    const questions = Object.fromEntries(
      Object.entries(spec.questions).map(([id, question]) => [id, wireQuestion(question)]),
    );
    const promptChars = state.length + JSON.stringify(questions).length;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await doFetch(`${vendor.baseUrl}/v1/systemone`, {
        method: "POST",
        headers,
        body: JSON.stringify({ state, model: modelId, questions }),
        signal: controller.signal,
      });
    } catch (err) {
      throw new ProviderError({
        kind: "transport",
        message: `request to ${vendor.baseUrl}/v1/systemone failed: ${String(err)}`,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      // 5xx maps to `server` via errorKindForStatus, so the retry policy backs off
      // like any 5xx. The vendor was reached, so the attempt's estimated input spend
      // rides on the error (C2).
      throw withAttemptCost(
        new ProviderError({
          kind: errorKindForStatus(res.status),
          message: `systemone call failed (${res.status}): ${bodyText.slice(0, 300)}`,
        }),
        attemptCost(started, promptChars),
      );
    }
    let json: SystemOneResponse;
    try {
      json = (await res.json()) as SystemOneResponse;
    } catch (err) {
      throw withAttemptCost(
        new ProviderError({
          kind: "transport",
          message: `systemone call returned 200 but the body did not parse: ${String(err)}`,
        }),
        attemptCost(started, promptChars),
      );
    }
    const usage = json.usage ?? {};
    const isMetered = Number.isInteger(usage.input_tokens);
    const tokensIn = isMetered ? (usage.input_tokens as number) : estimateTokens(promptChars);
    // The identity the cost record carries is the build that answered: a vendor that
    // resolves an alias names the dated model in its reply, and tracing the requested
    // alias instead would hide which build was measured.
    const servedModelId =
      typeof json.model === "string" && json.model.length > 0 ? json.model : modelId;
    /** The billed spend of this round trip: input-priced, output free — the row's
     * `out: 0` is what makes the output tokens free, and a reply that fails validation
     * still cost what it cost. */
    const billedCost = (outTokens: number) =>
      computeCost(
        servedModelId,
        model.priceMicroUsdPerMTok,
        tokensIn,
        outTokens,
        Date.now() - started,
        !isMetered,
      );
    const rawAnswers = json.answers;
    if (typeof rawAnswers !== "object" || rawAnswers === null) {
      throw withAttemptCost(
        new ProviderError({
          kind: "transport",
          message: "systemone call has no answers object",
        }),
        billedCost(usage.output_tokens ?? 0),
      );
    }
    const answers: Record<string, DecisionAnswer> = {};
    for (const id of Object.keys(spec.questions)) {
      const raw = rawAnswers[id];
      const answer =
        typeof raw === "object" && raw !== null ? toDecisionAnswer(id, raw, spec) : undefined;
      if (answer === undefined) {
        throw withAttemptCost(
          new ProviderError({
            kind: "transport",
            message: `decision answer for "${id}" is malformed, out of range, or off the option set`,
          }),
          billedCost(usage.output_tokens ?? 0),
        );
      }
      answers[id] = answer;
    }
    return { answers, cost: billedCost(usage.output_tokens ?? 0) };
  }

  return {
    modelId,
    decide: (spec) =>
      // The privacy guard at the seam (ADR-0043, ADR-0044 PromptSpec parity): a
      // personal-data spec may never reach a vendor whose config forbids it. The
      // failure is raised before the wire, so the refusal spends nothing and the
      // caller's fail-open path (escalate to the LLM reviewer) runs.
      spec.personalData && !vendor.personalDataAllowed
        ? Effect.fail(
            new ProviderError({
              kind: "bad_request",
              message:
                `model ${modelId}: personal-data decision call, but the vendor at ` +
                `${vendor.baseUrl} does not allow personal data (personalDataAllowed: false)`,
            }),
          )
        : Effect.tryPromise({ try: () => decideWire(spec), catch: toProviderError }),
  };
}
