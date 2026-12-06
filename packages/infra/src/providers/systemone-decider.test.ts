import { describe, expect, it } from "vite-plus/test";
import { Effect } from "effect";
import type { DecisionSpec } from "@app/rag-core";
import { runFail } from "@app/rag-core/testing";
import type { FetchLike } from "./chat-wire";
import { createSystemOneDecider } from "./systemone-decider";
import type { ModelConfig, VendorConfig } from "./provider-config";

/**
 * The System One decision adapter, driven entirely by a fake wire.
 *
 * The wire is the vendor's own typed-question protocol: the seam's three question
 * types pass through with two shape differences only — a score rubric is an ordered
 * array of `{id, instruction}` rows, and the state is one string. The reply's answers
 * must come back typed and range-checked, and every refusal is a `ProviderError` the
 * caller's fail-open path reads as a vendor failure. The row prices input tokens only,
 * so the cost and any failed attempt's estimate are input-only too.
 */

const VENDOR: VendorConfig = {
  baseUrl: "https://decide.invalid",
  apiKeyEnv: "DECIDER_KEY",
  protocol: "systemone",
  freeTier: false,
  personalDataAllowed: true,
  models: {},
};

const MODEL: ModelConfig = {
  capabilities: ["decide"],
  priceMicroUsdPerMTok: { in: 1000, out: 0 },
};

const spec: DecisionSpec = {
  state: "the state under judgment",
  personalData: false,
  questions: {
    supported: {
      type: "noul",
      instructions: "Does the state mention judgment?",
      criteria: { true: "It states a judgment", false: "It does not" },
    },
    pick: {
      type: "choice",
      instructions: "Which kind of text is the state?",
      criteria: { chat: null, other: "anything else" },
    },
    grade: {
      type: "score",
      instructions: "Grade the state's quality.",
      criteria: ["weak", "fair", "strong"],
    },
  },
};

const captured: { url?: string; body?: Record<string, unknown> } = {};

function reply(
  payload: unknown,
  status = 200,
  usage: { input_tokens?: number; output_tokens?: number } = {
    input_tokens: 120,
    output_tokens: 10,
  },
): FetchLike {
  return async (input, init) => {
    captured.url = input;
    captured.body = JSON.parse(init.body) as Record<string, unknown>;
    return new Response(status === 200 ? JSON.stringify(payload) : "upstream exploded", {
      status,
    });
  };
}

function decider(fetchImpl: FetchLike, overrides: Partial<{ vendor: VendorConfig }> = {}) {
  return createSystemOneDecider({
    vendor: overrides.vendor ?? VENDOR,
    modelId: "clef:27b",
    model: MODEL,
    apiKey: "sk-decider",
    fetchImpl,
  });
}

const GOOD_ANSWERS = {
  answers: {
    supported: { type: "noul", noul: 0.9 },
    pick: {
      type: "choice",
      choice: "chat",
      probabilities: { chat: 0.8, other: 0.2 },
      confidence: 0.7,
    },
    grade: {
      type: "score",
      score: 1.4,
      probabilities: { "0": 0.1, "1": 0.4, "2": 0.5 },
      confidence: 0.6,
    },
  },
  usage: { input_tokens: 120, output_tokens: 10 },
};

describe("systemone decider — the wire carries the seam's question types", () => {
  it("posts the state, model and questions to the vendor's own path", async () => {
    const d = decider(reply(GOOD_ANSWERS));
    const { answers } = await Effect.runPromise(d.decide(spec));

    expect(captured.url).toBe("https://decide.invalid/v1/systemone");
    expect(captured.body?.["state"]).toBe("the state under judgment");
    expect(captured.body?.["model"]).toBe("clef:27b");
    const questions = captured.body?.["questions"] as Record<string, Record<string, unknown>>;
    // A noul question's criteria are dropped on this wire, so the instruction is the
    // only carrier a noul rule has here. Pinned with criteria on the input, so a
    // future `wireQuestion` change that starts forwarding them is visible.
    expect(questions.supported).toEqual({
      type: "noul",
      instructions: "Does the state mention judgment?",
    });
    expect(questions.pick).toEqual({
      type: "choice",
      instructions: "Which kind of text is the state?",
      criteria: { chat: "chat", other: "anything else" },
    });
    // The one shape difference: a score rubric is ordered rows, so the reply's
    // probabilities arrive keyed by the level's position.
    expect(questions.grade).toEqual({
      type: "score",
      instructions: "Grade the state's quality.",
      criteria: [
        { id: "0", instruction: "weak" },
        { id: "1", instruction: "fair" },
        { id: "2", instruction: "strong" },
      ],
    });

    // And the answers came back typed.
    expect(answers.supported).toEqual({ type: "noul", noul: 0.9 });
    expect(answers.pick).toEqual({
      type: "choice",
      choice: "chat",
      probabilities: { chat: 0.8, other: 0.2 },
      confidence: 0.7,
    });
    expect(answers.grade).toEqual({
      type: "score",
      score: 1.4,
      legend: { "0": "weak", "1": "fair", "2": "strong" },
      probabilities: { "0": 0.1, "1": 0.4, "2": 0.5 },
      confidence: 0.6,
    });
  });

  it("meters the reply's input tokens and prices output at zero", async () => {
    const { cost } = await Effect.runPromise(decider(reply(GOOD_ANSWERS)).decide(spec));
    // 120 input tokens at 1,000 micro-USD per MTok — rounded up to one micro-USD —
    // and the row's output price is zero, so the output count adds nothing.
    expect(cost.tokensIn).toBe(120);
    expect(cost.tokensOut).toBe(10);
    expect(cost.costMicroUsd).toBe(1);
    expect(cost.estimated).toBe(false);
    expect(cost.modelId).toBe("clef:27b");
  });

  it("serialises a JSON state rather than dropping it", async () => {
    const jsonSpec: DecisionSpec = {
      ...spec,
      state: { claim: "x", evidence: ["y"] },
    };
    await Effect.runPromise(decider(reply(GOOD_ANSWERS)).decide(jsonSpec));
    expect(captured.body?.["state"]).toBe(JSON.stringify(jsonSpec.state));
  });

  it("traces the model the vendor says answered, not only the requested alias", async () => {
    const { cost } = await Effect.runPromise(
      decider(reply({ ...GOOD_ANSWERS, model: "clef:27b-2026-01" })).decide(spec),
    );
    expect(cost.modelId).toBe("clef:27b-2026-01");
  });
});

describe("systemone decider — a refusal is a typed ProviderError", () => {
  it("refuses a personal-data call on a vendor that forbids it, before the wire", async () => {
    let called = false;
    const fetchImpl: FetchLike = async () => {
      called = true;
      return new Response("{}", { status: 200 });
    };
    const d = decider(fetchImpl, {
      vendor: { ...VENDOR, personalDataAllowed: false },
    });
    const err = await runFail(d.decide({ ...spec, personalData: true }));
    expect(err.kind).toBe("bad_request");
    expect(err.message).toContain("does not allow personal data");
    expect(called).toBe(false);
    expect(err.attemptCosts ?? []).toEqual([]);
  });

  it("maps a 5xx to a server failure and prices the attempted input", async () => {
    const err = await runFail(decider(reply({}, 503)).decide(spec));
    expect(err.kind).toBe("server");
    expect(err.message).toContain("503");
    const [attempt] = err.attemptCosts ?? [];
    expect(attempt, "a vendor-reaching failure carries its estimated spend").toBeDefined();
    expect(attempt!.estimated).toBe(true);
    expect(attempt!.tokensIn).toBeGreaterThan(0);
    expect(attempt!.costMicroUsd).toBeGreaterThan(0);
  });

  it("fails a reply whose answers object is absent", async () => {
    const err = await runFail(decider(reply({ usage: { input_tokens: 5 } })).decide(spec));
    expect(err.kind).toBe("transport");
    expect(err.message).toContain("no answers object");
    expect(err.attemptCosts).toHaveLength(1);
  });

  it("fails an answer that is missing, malformed or off the option set", async () => {
    const missing = await runFail(
      decider(
        reply({
          answers: { ...GOOD_ANSWERS.answers, pick: undefined },
          usage: { input_tokens: 5 },
        }),
      ).decide(spec),
    );
    expect(missing.kind).toBe("transport");

    const offSet = await runFail(
      decider(
        reply({
          answers: {
            ...GOOD_ANSWERS.answers,
            pick: { type: "choice", choice: "not-an-option" },
          },
          usage: { input_tokens: 5 },
        }),
      ).decide(spec),
    );
    expect(offSet.kind).toBe("transport");
    expect(offSet.message).toContain('answer for "pick"');
  });

  it("retries nothing itself: the seam returns the vendor failure", async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls += 1;
      return new Response("down", { status: 500 });
    };
    await runFail(decider(fetchImpl).decide(spec));
    expect(calls).toBe(1);
  });
});

describe("systemone decider — construction", () => {
  it("refuses a model that does not declare the decide capability", () => {
    expect(() =>
      createSystemOneDecider({
        vendor: VENDOR,
        modelId: "not-a-decider",
        model: { capabilities: ["generate"], priceMicroUsdPerMTok: { in: 1, out: 1 } },
        apiKey: "sk",
      }),
    ).toThrow(/does not support decide/);
  });
});
