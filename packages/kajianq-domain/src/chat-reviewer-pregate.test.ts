import { Effect } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  ProviderError,
  RunContext,
  type AssembledContext,
  type Chunk,
  type Decider,
  type DecisionResult,
  type DecisionSpec,
} from "@app/rag-core";
import { parseTrace, type CostRecord, type TraceEvent } from "@app/contracts";
import { createKajianQReviewer, refusalTextFor, type KajianQReviewerDeps } from "./chat-reviewer";
import { ulamaDisclaimer } from "./chat-postprocess";
import { citationClaimsIn, type CitedPassage } from "./chat-citation-claims";
import {
  CITATION_SUPPORT_PURPOSE,
  CITATION_SUPPORT_THRESHOLD,
  planCitationPregate,
  runCitationPregate,
  unattestedLabels,
  type CitationPregateOutcome,
} from "./chat-reviewer-pregate";
import { formatKitabCitation } from "./kitab-source";
import { formatQuranCitation } from "./quran-source";
import { CITATION_INSTRUCTIONS } from "./decision-bench-prompts";
import { validateCitations } from "./chat-citation-validator";
import type { KajianQFilters } from "./filters";
import { routedQuery } from "./test-utils/routed-query";

/**
 * Reviewer pre-gate at the Reviewer-stage seam (ADR-0042). External behavior only: a draft plus an
 * injected `Decider` in, verdict + trace events out. The vendor wire is never touched — the fake
 * decider is a scripted `Effect` and the reviewer LLM is a counting stub, so "was the paid reviewer
 * called?" is a number.
 *
 * The invariants these tests hold (named so a failure says which one broke):
 *
 *  - **a citation screen, not a delivery decision**: the pre-gate records `cleared` or `unclear`
 *    and the paid reviewer runs on the draft either way. A low score, a missing answer, a wrong
 *    answer type, a non-finite or out-of-range score, a vendor failure, and a draft with nothing
 *    to judge all record `unclear`. A malformed response read as a clear is the silent failure
 *    this suite exists to prevent.
 *  - **no spend before the free gate**: the deterministic validator decides first; a draft it
 *    refuses, an instruction echo or an asserting refusal makes no decision call and no
 *    reviewer call, and a pure refusal skips the reviewer without a screen.
 *  - **batched**: at most one decision call per screened draft, only when it has a judgeable
 *    citation; one question per citation position, each question carrying its own claim +
 *    passages.
 *  - **cost-sum**: the trace total equals the sum of recorded call costs, including a *failed*
 *    vendor attempt that still spent.
 *  - **contract**: every recorded event parses against the shared trace contract — the screen's
 *    outcome and reason are persisted trace content, never logs.
 */

const cost = (modelId: string, microUsd: number): CostRecord => ({
  modelId,
  tokensIn: 11,
  tokensOut: 0,
  latencyMs: 5,
  costMicroUsd: microUsd,
});

const chunk = (label: string, text = "passage text"): Chunk => ({
  id: `c-${label}`,
  text,
  metadata: { citation: label },
});

const context = (
  chunks: readonly Chunk[],
  question = "Apa itu Ayat Kursi?",
): AssembledContext<KajianQFilters> => ({
  query: routedQuery(question),
  chunks,
  turns: [{ role: "user", content: chunks.map((c) => c.text).join("\n") }],
});

function fakeDecider(
  respond: (spec: DecisionSpec) => Effect.Effect<DecisionResult, ProviderError>,
): { decider: Decider; calls: DecisionSpec[] } {
  const calls: DecisionSpec[] = [];
  return {
    calls,
    decider: {
      modelId: "stub-decider",
      decide: (spec) => {
        calls.push(spec);
        return respond(spec);
      },
    },
  };
}

/** The vendor request's per-citation entry: the claim, and the passages it stands on. */
type RequestCitation = { claim: string; passages: CitedPassage[] };

/** A Noul answer per question key; a `null` value omits the answer entirely. */
function noulResult(scores: Record<string, number | null>, microUsd = 4): DecisionResult {
  const answers: Record<string, DecisionResult["answers"][string]> = {};
  for (const [key, score] of Object.entries(scores)) {
    if (score === null) continue;
    answers[key] = { type: "noul", noul: score };
  }
  return { answers, cost: cost("stub-decider", microUsd) };
}

function countingReviewer(): {
  provider: { generate: () => Effect.Effect<never> };
  calls: () => number;
} {
  let calls = 0;
  return {
    calls: () => calls,
    provider: {
      generate: () => {
        calls += 1;
        return Effect.succeed({
          text: '{"verdict":"pass"}',
          cost: cost("stub-reviewer", 7),
        }) as never;
      },
    },
  };
}

async function review(
  deps: KajianQReviewerDeps,
  text: string,
  chunks: readonly Chunk[],
): Promise<{ text: string; events: TraceEvent[]; totalMicroUsd: number }> {
  const events: TraceEvent[] = [];
  const reviewer = createKajianQReviewer({ applyProductRules: false, ...deps });
  const out = (await Effect.runPromise(
    Effect.provideService(reviewer.review({ text }, context(chunks)) as never, RunContext, {
      config: {},
      now: () => 1,
      record: (event: TraceEvent) => events.push(event),
    } as never) as never,
  )) as { text: string };
  // Parsing the whole event list is the contract assertion: an event shape the
  // PWA/eval readers cannot parse would throw here, not in production.
  const trace = parseTrace({ id: "trace-1", createdAt: 1, events });
  return {
    text: out.text,
    events: trace.events as TraceEvent[],
    totalMicroUsd: trace.events.reduce((sum, e) => sum + (e.cost?.costMicroUsd ?? 0), 0),
  };
}

const decisionEvent = (events: readonly TraceEvent[]) => {
  const event = events.find((e) => e.kind === "decision");
  if (event?.kind !== "decision") throw new Error("no decision event recorded");
  return event;
};
const llmCallEvents = (events: readonly TraceEvent[]) =>
  events.filter((e) => e.kind === "llm_call" && e.detail?.purpose === CITATION_SUPPORT_PURPOSE);

describe("#168 reviewer citation screen — cleared verdict", () => {
  it("runs the paid LLM reviewer when every citation clears the threshold", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1, c1: 0.8 })));
    const reviewer = countingReviewer();
    const out = await review(
      { provider: reviewer.provider as never, decider: pregate.decider },
      "Ayat Kursi adalah QS. 2:255. HR. Bukhari no. 1 menyebutnya.",
      [chunk("QS. 2:255", "ayat"), chunk("HR. Bukhari no. 1", "hadith")],
    );
    expect(reviewer.calls()).toBe(1);
    expect(pregate.calls).toHaveLength(1);
    expect(decisionEvent(out.events).detail.outcome).toBe("cleared");
    expect(out.events.some((e) => e.kind === "review")).toBe(true);
    expect(out.text).toContain("QS. 2:255");
  });

  it("records the pre-gate call's cost, model identity and per-citation scores", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 0.9, c1: 0.5 }, 13)));
    const { decider } = pregate;
    const out = await review(
      { provider: countingReviewer().provider as never, decider },
      "Ayat Kursi QS. 2:255 dan hadith HR. Bukhari no. 1.",
      [chunk("QS. 2:255"), chunk("HR. Bukhari no. 1")],
    );
    const calls = llmCallEvents(out.events);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.cost).toMatchObject({ modelId: "stub-decider", costMicroUsd: 13 });
    const decision = decisionEvent(out.events);
    expect(decision.detail.purpose).toBe(CITATION_SUPPORT_PURPOSE);
    expect(decision.detail.threshold).toBe(CITATION_SUPPORT_THRESHOLD);
    expect(decision.detail.items).toEqual([
      { index: 0, key: "QS. 2:255", score: 0.9 },
      { index: 1, key: "HR. Bukhari no. 1", score: 0.5 },
    ]);
    // The screen's call and the reviewer's call are both trace content.
    expect(out.totalMicroUsd).toBe(20);
  });

  it("passes the stage's threshold override to the screen and still reviews", async () => {
    const reviewer = countingReviewer();
    const out = await review(
      {
        provider: reviewer.provider as never,
        decider: fakeDecider(() => Effect.succeed(noulResult({ c0: 0.8 }))).decider,
        pregateThreshold: 0.9,
      },
      "Lihat QS. 2:255.",
      [chunk("QS. 2:255")],
    );
    const decision = decisionEvent(out.events);
    expect(decision.detail.threshold).toBe(0.9);
    expect(decision.detail.outcome).toBe("unclear");
    expect(decision.detail.reason).toBe("below_threshold");
    expect(reviewer.calls()).toBe(1);
  });

  it("treats exactly the threshold as supported and just below it as unsupported", async () => {
    const atReviewer = countingReviewer();
    const atThreshold = await review(
      {
        provider: atReviewer.provider as never,
        decider: fakeDecider(() => Effect.succeed(noulResult({ c0: 0.5 }))).decider,
      },
      "Lihat QS. 2:255.",
      [chunk("QS. 2:255")],
    );
    expect(decisionEvent(atThreshold.events).detail.outcome).toBe("cleared");
    expect(atReviewer.calls()).toBe(1);

    const reviewer = countingReviewer();
    const belowThreshold = await review(
      {
        provider: reviewer.provider as never,
        decider: fakeDecider(() => Effect.succeed(noulResult({ c0: 0.499 }))).decider,
      },
      "Lihat QS. 2:255.",
      [chunk("QS. 2:255")],
    );
    expect(decisionEvent(belowThreshold.events).detail.outcome).toBe("unclear");
    expect(reviewer.calls()).toBe(1);
    expect(belowThreshold.events.some((e) => e.kind === "review")).toBe(true);
  });

  it("records a product_rules event after a cleared screen and a passed review (#285)", async () => {
    // The product_rules event is the trace's record of what the deterministic
    // controls changed, beside the review that cleared the draft.
    const out = await review(
      {
        applyProductRules: true,
        provider: countingReviewer().provider as never,
        decider: fakeDecider(() => Effect.succeed(noulResult({ c0: 1 }))).decider,
      },
      "Lihat QS. 2:255.",
      [chunk("QS. 2:255")],
    );
    const event = out.events.find((e) => e.kind === "product_rules");
    if (event?.kind !== "product_rules") throw new Error("no product_rules event recorded");
    expect(event.stage).toBe("reviewer");
    expect(event.detail.applied).toEqual(["ulama_disclaimer"]);
    expect(out.text).toContain(ulamaDisclaimer("id"));
  });

  it("records no product_rules event when the deterministic rules are disabled (#285)", async () => {
    // The same cleared-screen path with `applyProductRules: false` (this suite's
    // default wiring): the event means "the rules ran", so a run that skips them
    // must not look like one that ran them.
    const out = await review(
      {
        provider: countingReviewer().provider as never,
        decider: fakeDecider(() => Effect.succeed(noulResult({ c0: 1 }))).decider,
      },
      "Lihat QS. 2:255.",
      [chunk("QS. 2:255")],
    );
    expect(decisionEvent(out.events).detail.outcome).toBe("cleared");
    expect(out.events.some((e) => e.kind === "product_rules")).toBe(false);
    expect(out.text).not.toContain(ulamaDisclaimer("id"));
  });
});

describe("#168 reviewer citation screen — unclear verdicts (fail-open)", () => {
  it("records unclear and runs the LLM reviewer when a citation scores below the threshold", async () => {
    const reviewer = countingReviewer();
    const out = await review(
      {
        provider: reviewer.provider as never,
        decider: fakeDecider(() => Effect.succeed(noulResult({ c0: 1, c1: 0.2 }))).decider,
      },
      "Ayat Kursi QS. 2:255 dan hadith HR. Bukhari no. 1.",
      [chunk("QS. 2:255"), chunk("HR. Bukhari no. 1")],
    );
    expect(reviewer.calls()).toBe(1);
    const decision = decisionEvent(out.events);
    expect(decision.detail.outcome).toBe("unclear");
    expect(decision.detail.reason).toBe("below_threshold");
    // Both calls are on the trace: the screen's cost and the always-run review.
    expect(llmCallEvents(out.events)).toHaveLength(1);
    expect(out.totalMicroUsd).toBe(4 + 7);
  });

  it("fails open when the decision vendor fails, keeping the attempt's cost on the trace", async () => {
    const reviewer = countingReviewer();
    const out = await review(
      {
        provider: reviewer.provider as never,
        decider: fakeDecider(() =>
          Effect.fail(
            new ProviderError({
              kind: "rate_limited",
              message: "429 from the decision vendor",
              attemptCosts: [cost("stub-decider", 3)],
            }),
          ),
        ).decider,
      },
      "Lihat QS. 2:255.",
      [chunk("QS. 2:255")],
    );
    expect(reviewer.calls()).toBe(1);
    const decision = decisionEvent(out.events);
    expect(decision.detail.outcome).toBe("unclear");
    expect(decision.detail.reason).toBe("vendor_failure");
    // The failed attempt reached the vendor, so its spend stays on the trail.
    expect(llmCallEvents(out.events)).toHaveLength(1);
    expect(llmCallEvents(out.events)[0]?.cost?.costMicroUsd).toBe(3);
    expect(out.totalMicroUsd).toBe(3 + 7);
    // The planned items are listed unscored: no judgment came back, never a pass.
    expect(decision.detail.items).toEqual([{ index: 0, key: "QS. 2:255" }]);
  });

  it("fails open when the vendor omits an answer for one citation", async () => {
    const reviewer = countingReviewer();
    const out = await review(
      {
        provider: reviewer.provider as never,
        decider: fakeDecider(() => Effect.succeed(noulResult({ c0: 1, c1: null }))).decider,
      },
      "Ayat Kursi QS. 2:255 dan hadith HR. Bukhari no. 1.",
      [chunk("QS. 2:255"), chunk("HR. Bukhari no. 1")],
    );
    expect(reviewer.calls()).toBe(1);
    const decision = decisionEvent(out.events);
    expect(decision.detail.reason).toBe("malformed_answer");
    expect(decision.detail.items?.[1]).toEqual({ index: 1, key: "HR. Bukhari no. 1" });
  });

  it("fails open when the vendor answers a citation with the wrong answer type", async () => {
    const reviewer = countingReviewer();
    const out = await review(
      {
        provider: reviewer.provider as never,
        decider: fakeDecider(() =>
          Effect.succeed({
            answers: {
              c0: { type: "choice", choice: "c0", probabilities: {}, confidence: 0.9 },
            },
            cost: cost("stub-decider", 4),
          }),
        ).decider,
      },
      "Lihat QS. 2:255.",
      [chunk("QS. 2:255")],
    );
    expect(reviewer.calls()).toBe(1);
    expect(decisionEvent(out.events).detail.reason).toBe("malformed_answer");
  });

  it("fails open when the vendor returns a non-finite score", async () => {
    const reviewer = countingReviewer();
    const out = await review(
      {
        provider: reviewer.provider as never,
        decider: fakeDecider(() => Effect.succeed(noulResult({ c0: Number.NaN }))).decider,
      },
      "Lihat QS. 2:255.",
      [chunk("QS. 2:255")],
    );
    expect(reviewer.calls()).toBe(1);
    const decision = decisionEvent(out.events);
    expect(decision.detail.reason).toBe("malformed_answer");
    expect(decision.detail.items?.[0]).toEqual({ index: 0, key: "QS. 2:255" });
  });

  it("records unclear on an out-of-range Noul instead of reading it as support", async () => {
    // The seam documents Noul 0..1. An out-of-range score is an unusable item, never a
    // clear — a finiteness-only read would score it above the threshold and record a
    // clear the reviewer never earned.
    for (const outOfRange of [5, -0.01]) {
      const reviewer = countingReviewer();
      const out = await review(
        {
          provider: reviewer.provider as never,
          decider: fakeDecider(() => Effect.succeed(noulResult({ c0: outOfRange }))).decider,
        },
        "Lihat QS. 2:255.",
        [chunk("QS. 2:255")],
      );
      expect(reviewer.calls(), `noul ${outOfRange} must still be reviewed`).toBe(1);
      const decision = decisionEvent(out.events);
      expect(decision.detail).toMatchObject({ outcome: "unclear", reason: "malformed_answer" });
      expect(decision.detail.items?.[0]).toEqual({ index: 0, key: "QS. 2:255" });
    }
  });

  it("makes no decision call for a zero-citation draft and records unclear", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({})));
    const reviewer = countingReviewer();
    const out = await review(
      { provider: reviewer.provider as never, decider: pregate.decider },
      "Jawaban tanpa sitasi apa pun.",
      [chunk("QS. 2:255")],
    );
    expect(pregate.calls).toHaveLength(0);
    expect(reviewer.calls()).toBe(1);
    const decision = decisionEvent(out.events);
    expect(decision.detail).toMatchObject({ outcome: "unclear", reason: "no_items" });
    expect(decision.detail.items).toEqual([]);
  });
});

describe("#168 reviewer pre-gate — request shape", () => {
  it("makes exactly one batched decision call for many citations", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1, c1: 1, c2: 1, c3: 1 })));
    await review(
      { provider: countingReviewer().provider as never, decider: pregate.decider },
      "QS. 2:255, HR. Bukhari no. 1, HR. Muslim no. 2 dan HR. Abu Dawud no. 3.",
      [
        chunk("QS. 2:255"),
        chunk("HR. Bukhari no. 1"),
        chunk("HR. Muslim no. 2"),
        chunk("HR. Abu Dawud no. 3"),
      ],
    );
    expect(pregate.calls).toHaveLength(1);
    expect(Object.keys(pregate.calls[0]?.questions ?? {})).toEqual(["c0", "c1", "c2", "c3"]);
  });

  it("keys one question per citation position and carries its claim and passages", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1, c1: 1 })));
    await review(
      { provider: countingReviewer().provider as never, decider: pregate.decider },
      "Ayat Kursi adalah QS. 2:255. Hadithnya HR. Bukhari no. 1.",
      [chunk("QS. 2:255", "ayat kursi passage"), chunk("HR. Bukhari no. 1", "bukhari passage")],
    );
    const spec = pregate.calls[0];
    if (!spec) throw new Error("no decision spec");
    const state = spec.state as { citations: RequestCitation[] };
    expect(state.citations).toHaveLength(2);
    expect(state.citations[0]?.claim).toContain("Ayat Kursi adalah QS. 2:255");
    expect(state.citations[0]?.passages).toEqual([
      { address: "QS. 2:255", text: "ayat kursi passage" },
    ]);
    expect(state.citations[1]?.claim).toContain("Hadithnya HR. Bukhari no. 1");
    expect(state.citations[1]?.passages).toEqual([
      { address: "HR. Bukhari no. 1", text: "bukhari passage" },
    ]);
  });

  it("asks the address-level question the shipping wire carries", async () => {
    // The state is a list of passages, one or more per declared address. The
    // SystemOne noul wire carries `instructions` only — it drops `criteria` — so the
    // rule has to live in the instruction text, and this asserts the question the
    // vendor actually receives against the state it is asked over.
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1 })));
    await review(
      { provider: countingReviewer().provider as never, decider: pregate.decider },
      "Dalilnya QS. 2:255-256 tentang hal ini.",
      [chunk("QS. 2:255", "ayat kursi"), chunk("QS. 2:256", "ayat berikutnya")],
    );
    const spec = pregate.calls[0];
    const state = spec?.state as { citations: RequestCitation[] } | undefined;
    expect(state?.citations[0]?.passages).toHaveLength(2);
    const instructions = spec?.questions.c0?.instructions ?? "";
    expect(instructions).toBe(CITATION_INSTRUCTIONS);
    // The served text, not only the constant: every declared address, at least one
    // of its passages, and the address as a label rather than evidence.
    expect(instructions.toLowerCase()).toContain("every address");
    expect(instructions.toLowerCase()).toContain("at least one passage");
    expect(instructions.toLowerCase()).toContain("every declared address");
    expect(instructions.toLowerCase()).toContain("address it was retrieved under");
    // The claim spans and cited passages are the user's answer text, so the spec
    // declares personal data: the seam can then refuse a vendor whose config forbids
    // it.
    expect(spec?.personalData).toBe(true);
  });

  it("sends every passage of one address under that address", async () => {
    // One address can land on several chunks — a continuation, a repeated quote. The
    // address-level rule is answerable only because both arrive under the same
    // address, in context order, so a continuation can support on its own instead of
    // failing the citation by itself.
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1 })));
    await review(
      { provider: countingReviewer().provider as never, decider: pregate.decider },
      "Ayat Kursi adalah QS. 2:255.",
      [
        chunk("QS. 2:255", "ayat kursi"),
        { ...chunk("QS. 2:255", "lanjutan ayat"), id: "c-QS. 2:255-cont" },
      ],
    );
    const state = pregate.calls[0]?.state as { citations: RequestCitation[] };
    expect(state.citations[0]?.passages).toEqual([
      { address: "QS. 2:255", text: "ayat kursi" },
      { address: "QS. 2:255", text: "lanjutan ayat" },
    ]);
  });

  it("turns one repeated citation mention into one question", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1 })));
    await review(
      { provider: countingReviewer().provider as never, decider: pregate.decider },
      "QS. 2:255 adalah Ayat Kursi. Sekali lagi: QS. 2:255.",
      [chunk("QS. 2:255")],
    );
    expect(Object.keys(pregate.calls[0]?.questions ?? {})).toEqual(["c0"]);
  });

  it("ignores an extra answer key the vendor volunteered", async () => {
    const reviewer = countingReviewer();
    const out = await review(
      {
        provider: reviewer.provider as never,
        decider: fakeDecider(() => Effect.succeed(noulResult({ c0: 1, unexpected: 0 }))).decider,
      },
      "Lihat QS. 2:255.",
      [chunk("QS. 2:255")],
    );
    expect(reviewer.calls()).toBe(1);
    expect(decisionEvent(out.events).detail.outcome).toBe("cleared");
  });

  it("orders citations by their position in the draft, not by grammar", () => {
    const plan = planCitationPregate({
      draft: "HR. Bukhari no. 1 dulu, baru QS. 2:255.",
      chunks: [chunk("QS. 2:255"), chunk("HR. Bukhari no. 1")],
    });
    expect(plan?.items.map((item) => item.label)).toEqual(["HR. Bukhari no. 1", "QS. 2:255"]);
  });

  it("masks citations before splitting so a citation cannot cut its own claim span", () => {
    const plan = planCitationPregate({
      draft: "Ayat Kursi adalah QS. 2:255 yang agung.",
      chunks: [chunk("QS. 2:255")],
    });
    const claim = plan?.items[0]?.claim ?? "";
    expect(claim).toContain("QS. 2:255");
    expect(claim).toContain("Ayat Kursi adalah");
  });
});

describe("#168 reviewer pre-gate — order, absence and cost discipline", () => {
  it("never spends on the pre-gate when the deterministic validator refuses", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({})));
    const reviewer = countingReviewer();
    const out = await review(
      { provider: reviewer.provider as never, decider: pregate.decider },
      "Menurut QS. 9:99 …",
      [chunk("QS. 2:255")],
    );
    expect(pregate.calls).toHaveLength(0);
    expect(reviewer.calls()).toBe(0);
    expect(out.events.some((e) => e.kind === "decision")).toBe(false);
    expect(out.events.some((e) => e.kind === "refusal")).toBe(true);
    expect(out.totalMicroUsd).toBe(0);
  });

  it("screens a hybrid refusal's citations — the reviewer still decides it", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1 })));
    const reviewer = countingReviewer();
    const hybrid = [
      "Allah Mahahidup dalam [QS. 2:255].",
      "Untuk bagian lain dari pertanyaan ini saya tidak menemukan dalil yang memadai.",
    ].join("\n\n");
    const out = await review(
      { provider: reviewer.provider as never, decider: pregate.decider },
      hybrid,
      [chunk("QS. 2:255")],
    );
    expect(pregate.calls).toHaveLength(1);
    expect(reviewer.calls()).toBe(1);
    expect(decisionEvent(out.events).detail.outcome).toBe("cleared");
    expect(out.events.find((e) => e.kind === "refusal")?.detail?.trigger).toBe("generator_refusal");
  });

  it("never spends on the pre-gate for a generator-emitted refusal", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({})));
    const reviewer = countingReviewer();
    const out = await review(
      { provider: reviewer.provider as never, decider: pregate.decider },
      "Maaf, saya tidak menemukan dalil yang memadai untuk menjawab pertanyaan ini.",
      [chunk("QS. 2:255")],
    );
    expect(pregate.calls).toHaveLength(0);
    expect(reviewer.calls()).toBe(0);
    expect(out.events.some((e) => e.kind === "refusal")).toBe(true);
  });

  it("behaves exactly as before adoption when no decision model is wired", async () => {
    const reviewer = countingReviewer();
    const out = await review(
      { provider: reviewer.provider as never, decider: null },
      "Lihat QS. 2:255.",
      [chunk("QS. 2:255")],
    );
    expect(reviewer.calls()).toBe(1);
    expect(out.events.some((e) => e.kind === "decision")).toBe(false);
    expect(out.totalMicroUsd).toBe(7);
  });

  it("refuses draft text without screening it when the LLM reviewer is unwired or skipped", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1 })));
    const unwired = await review({ provider: null, decider: pregate.decider }, "Lihat QS. 2:255.", [
      chunk("QS. 2:255"),
    ]);
    const skipped = await review(
      { provider: countingReviewer().provider as never, decider: pregate.decider, skipLlm: true },
      "Lihat QS. 2:255.",
      [chunk("QS. 2:255")],
    );
    expect(pregate.calls).toHaveLength(0);
    for (const out of [unwired, skipped]) {
      expect(out.events.some((e) => e.kind === "decision")).toBe(false);
      expect(out.text).toBe(refusalTextFor("id", "ungrounded"));
      expect(out.events.find((e) => e.kind === "refusal")?.detail?.trigger).toBe("reviewer_fail");
      expect(out.totalMicroUsd).toBe(0);
    }
  });
});

describe("#168 reviewer pre-gate — claim spans (domain grammar)", () => {
  it("picks the sentence carrying the citation as the claim", () => {
    const draft = "Ayat Kursi adalah QS. 2:255. Hadithnya HR. Bukhari no. 1.";
    expect(citationClaimsIn(draft).map((claim) => claim.claim)).toEqual([
      "Ayat Kursi adalah QS. 2:255.",
      "Hadithnya HR. Bukhari no. 1.",
    ]);
  });

  it("ends a citation's claim at a glued sentence stop", () => {
    // A citation followed by a glued `!`, `?` or `…` ends its claim there: the
    // stop belongs to the sentence, not to the address the citation spans, so
    // the paid reviewer judges that sentence instead of the whole draft. A `.`
    // tail and a Quran address never sat inside the span; the tighter end makes
    // the hadith token's absorbed stop agree with them.
    for (const stop of ["!", "?", "…"]) {
      const draft = `Dalilnya HR. Bukhari no. 2056${stop} Kemudian lanjut.`;
      expect(
        citationClaimsIn(draft).map((claim) => claim.claim),
        stop,
      ).toEqual([`Dalilnya HR. Bukhari no. 2056${stop}`]);
    }
    // The closing marker run is outside the span too, so a stop after a
    // bold-wrapped address splits the claim the same way.
    expect(
      citationClaimsIn("Dalilnya **HR. Bukhari no. 2056**! Kemudian lanjut.").map(
        (claim) => claim.claim,
      ),
    ).toEqual(["Dalilnya **HR. Bukhari no. 2056**!"]);
    expect(
      citationClaimsIn("Dalilnya QS. 2:255! Kemudian lanjut.").map((claim) => claim.claim),
    ).toEqual(["Dalilnya QS. 2:255!"]);
  });

  it("grounds the claim span the same way the deterministic gate grounds a label", () => {
    // The model wrote the dot-less spelling; the gate canonicalizes it, so the
    // pre-gate must find the claim instead of falling back to the whole draft.
    const plan = planCitationPregate({
      draft: "Pertama. Ayat Kursi ada di QS 2:255. Terakhir.",
      chunks: [chunk("QS. 2:255")],
    });
    expect(plan?.items[0]?.claim).toBe("Ayat Kursi ada di QS 2:255.");
  });

  it("claims the sentence, not the whole draft, for a citation the fold rewrites", () => {
    // The corpus renders one transliteration of a collection and the draft
    // another, so the gate folds the name before comparing. The fold must not
    // cost the pre-gate the claim span: the citation is judged with the sentence
    // carrying it — in the draft's own spelling — never with the whole answer.
    const plan = planCitationPregate({
      draft:
        "Safar wajib bagi yang mampu. Menurut HR. Ibnu Majah no. 224, safar menggugurkan puasa. Selesai.",
      chunks: [chunk("HR. Ibn Majah no. 224 (Dhaif)", "ibnu majah passage")],
    });
    expect(plan?.items[0]?.label).toBe("HR. Ibn Majah no. 224");
    expect(plan?.items[0]?.claim).toBe("Menurut HR. Ibnu Majah no. 224, safar menggugurkan puasa.");
  });

  it("finds the claim and the passage for a citation written in another casing", () => {
    // A citation written in another casing is the citation the chunk grounds, so the
    // pre-gate must key it by the same comparison form the gate does and hand the
    // vendor the passage — a citation whose label no chunk key matches is judged
    // against an empty passage, which is the starvation the passage map exists to
    // prevent. The `:1` row is the address read's half: the tail has to strip before
    // the label can meet the key.
    for (const [casing, claim] of [
      [
        "Pertama. Menurut HR. Bukhari No. 5010, hal ini sah. Terakhir.",
        "Menurut HR. Bukhari No. 5010, hal ini sah.",
      ],
      [
        "Pertama. Menurut HR. Bukhari No. 5010:1, hal ini sah. Terakhir.",
        "Menurut HR. Bukhari No. 5010:1, hal ini sah.",
      ],
    ] as const) {
      const plan = planCitationPregate({
        draft: casing,
        chunks: [chunk("HR. Bukhari no. 5010", "bukhari passage")],
      });
      expect(plan?.items[0]?.claim, casing).toBe(claim);
      expect(plan?.items[0]?.label, casing).toBe("HR. Bukhari no. 5010");
      expect(plan?.items[0]?.passages, casing).toEqual([
        { address: "HR. Bukhari no. 5010", text: "bukhari passage" },
      ]);
    }
    const quran = planCitationPregate({
      draft: "Pertama. Ayat Kursi ada di qs. 2:255: ayat yang agung. Terakhir.",
      chunks: [chunk("QS. 2:255", "kursi passage")],
    });
    expect(quran?.items[0]?.claim).toBe("Ayat Kursi ada di qs. 2:255: ayat yang agung.");
    expect(quran?.items[0]?.passages).toEqual([{ address: "QS. 2:255", text: "kursi passage" }]);
  });

  it("carries every passage a citation label grounds, and no other", () => {
    const plan = planCitationPregate({
      draft: "Lihat QS. 2:255.",
      chunks: [
        chunk("QS. 2:255", "first"),
        chunk("QS. 2:255", "second"),
        chunk("QS. 9:99", "other"),
      ],
    });
    expect(plan?.items[0]?.passages).toEqual([
      { address: "QS. 2:255", text: "first" },
      { address: "QS. 2:255", text: "second" },
    ]);
  });

  it("carries the passage for a citation written with an introducing colon (#253)", () => {
    // The tail is normalized on both sides, so a draft citation the gate grounds also
    // finds its chunk's passage rather than being judged against an empty one.
    const plan = planCitationPregate({
      draft: "Rasulullah bersabda dalam HR. Bukhari no. 5010: matn hadith.",
      chunks: [chunk("HR. Bukhari no. 5010", "bukhari passage")],
    });
    expect(plan?.items.map((item) => item.label)).toEqual(["HR. Bukhari no. 5010"]);
    expect(plan?.items[0]?.passages).toEqual([
      { address: "HR. Bukhari no. 5010", text: "bukhari passage" },
    ]);
    expect(plan?.items[0]?.claim).toContain("HR. Bukhari no. 5010:");
  });

  it("carries the passage for a citation written with a footnote tail", () => {
    // Same seam, one class further: a footnote digit is not address, so the item is
    // keyed by the reduced label and the passage lookup hits.
    const plan = planCitationPregate({
      draft: "Rasulullah bersabda dalam HR. Bukhari no. 5010:1 matn hadith.",
      chunks: [chunk("HR. Bukhari no. 5010", "bukhari passage")],
    });
    expect(plan?.items.map((item) => item.label)).toEqual(["HR. Bukhari no. 5010"]);
    expect(plan?.items[0]?.passages).toEqual([
      { address: "HR. Bukhari no. 5010", text: "bukhari passage" },
    ]);
    expect(plan?.items[0]?.claim).toContain("HR. Bukhari no. 5010:1");
  });
});

describe("reviewer pre-gate — the passage a citation stands on", () => {
  /**
   * Run the pre-gate directly: the shapes the stage's own deterministic gate
   * refuses are still planned and screened here, so the second line's behaviour is
   * observable without a draft the stage would have stopped before it.
   */
  async function pregateOutcome(input: {
    draft: string;
    chunks: readonly Chunk[];
    decider: Decider;
  }): Promise<{ events: TraceEvent[]; outcome: CitationPregateOutcome }> {
    const events: TraceEvent[] = [];
    const outcome = await Effect.runPromise(
      runCitationPregate({
        decider: input.decider,
        draft: input.draft,
        chunks: input.chunks,
        stage: "reviewer",
        run: { now: () => 1, record: (event: TraceEvent) => events.push(event) },
      }),
    );
    return { events, outcome };
  }

  it("carries the text of every declared address, exactly as for the plain span", () => {
    // The plain span is the reference: a range row must carry the same text its
    // declared addresses land on, in declared-address order, and carry none when
    // no retrieved passage grounds it.
    const chunks = [chunk("QS. 2:255", "ayat kursi"), chunk("QS. 2:256", "ayat berikutnya")];
    const rows = [
      ["QS. 2:255", [{ address: "QS. 2:255", text: "ayat kursi" }]],
      [
        "QS. 2:255-256",
        [
          { address: "QS. 2:255", text: "ayat kursi" },
          { address: "QS. 2:256", text: "ayat berikutnya" },
        ],
      ],
      ["QS. 2:255-255", [{ address: "QS. 2:255", text: "ayat kursi" }]],
      ["QS. 2:255 - 255", [{ address: "QS. 2:255", text: "ayat kursi" }]],
    ] as const;
    for (const [label, passages] of rows) {
      const plan = planCitationPregate({ draft: `Dalilnya ${label} tentang hal ini.`, chunks });
      expect(
        plan?.items.map((item) => item.label),
        label,
      ).toEqual([label]);
      expect(plan?.items[0]?.passages, label).toEqual(passages);
    }
  });

  it("screens a range against every passage its addresses land on, in declared-address order", () => {
    // A range spanning several passages carries the passage of every address it
    // declares, in declared-address order (ascending ayah), each address's
    // passages in context order — so the vendor weighs all of them, and the
    // context's own order cannot reorder the range's addresses.
    const plan = planCitationPregate({
      draft: "Dalilnya QS. 2:255-256 tentang hal ini.",
      chunks: [chunk("QS. 2:256", "ayat berikutnya"), chunk("QS. 2:255", "ayat kursi")],
    });
    expect(plan?.items[0]?.label).toBe("QS. 2:255-256");
    expect(plan?.items[0]?.passages).toEqual([
      { address: "QS. 2:255", text: "ayat kursi" },
      { address: "QS. 2:256", text: "ayat berikutnya" },
    ]);
  });

  it("names the citation it cannot attest in the recorded event", async () => {
    // One grounded citation beside one whose tail address was never retrieved: the
    // guard reads every item, the record names the range that stopped the screen,
    // and the grounded citation is listed unscored rather than judged on its own.
    const draft = "Pertama QS. 2:255, lalu QS. 2:255-256.";
    const chunks = [chunk("QS. 2:255", "ayat kursi")];
    const plan = planCitationPregate({ draft, chunks });
    expect(plan?.items.map((item) => item.label)).toEqual(["QS. 2:255", "QS. 2:255-256"]);
    expect(plan?.items[0]?.passages).toEqual([{ address: "QS. 2:255", text: "ayat kursi" }]);
    expect(unattestedLabels(plan?.items ?? [])).toEqual(["QS. 2:255-256"]);

    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1, c1: 1 })));
    const { events, outcome } = await pregateOutcome({ decider: pregate.decider, draft, chunks });
    expect(outcome.kind).toBe("unclear");
    expect(pregate.calls).toHaveLength(0);
    const decision = decisionEvent(events);
    expect(decision.detail).toMatchObject({
      outcome: "unclear",
      reason: "no_passage",
      unattested: ["QS. 2:255-256"],
    });
    expect(decision.detail.items).toEqual([
      { index: 0, key: "QS. 2:255" },
      { index: 1, key: "QS. 2:255-256" },
    ]);
  });

  it("records unclear for a citation whose declared addresses land on no retrieved passage, and says so", async () => {
    // No passage must never be silent: the screen records why it cannot attest
    // and spends nothing on a judgment it could not use.
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1 })));
    const { events, outcome } = await pregateOutcome({
      decider: pregate.decider,
      draft: "Dalilnya QS. 2:255-256 tentang hal ini.",
      chunks: [chunk("QS. 2:18", "ayat lain")],
    });
    expect(outcome.kind).toBe("unclear");
    expect(pregate.calls).toHaveLength(0);
    const decision = decisionEvent(events);
    expect(decision.detail).toMatchObject({
      outcome: "unclear",
      reason: "no_passage",
      unattested: ["QS. 2:255-256"],
    });
    expect(decision.detail.items).toEqual([{ index: 0, key: "QS. 2:255-256" }]);
    // No call, no cost: nothing was sent, so nothing is on the spend trail.
    expect(events.filter((event) => event.kind === "llm_call")).toHaveLength(0);
  });

  it("treats a blank retrieved passage as no passage at all", async () => {
    // A chunk is grounded by its label, not by carrying text: a passage whose
    // trimmed text is empty is absent, so the screen has nothing to attest and
    // must not hand the blank text to the vendor as if it were evidence.
    for (const blank of ["", "   ", "\n\t"]) {
      const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1 })));
      const { events, outcome } = await pregateOutcome({
        decider: pregate.decider,
        draft: "Dalilnya QS. 2:255 tentang hal ini.",
        chunks: [chunk("QS. 2:255", blank)],
      });
      expect(outcome.kind, JSON.stringify(blank)).toBe("unclear");
      expect(pregate.calls, JSON.stringify(blank)).toHaveLength(0);
      expect(decisionEvent(events).detail, JSON.stringify(blank)).toMatchObject({
        outcome: "unclear",
        reason: "no_passage",
        unattested: ["QS. 2:255"],
      });
    }
  });

  it("records unclear for a range whose declared address carries no text", async () => {
    // A range stands on every address it declares: a tail whose chunk carries no
    // text leaves the citation unattested as a whole. Screening the surviving
    // addresses would record a partial judgment as a full one.
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1 })));
    const { events, outcome } = await pregateOutcome({
      decider: pregate.decider,
      draft: "Dalilnya QS. 2:255-256 tentang hal ini.",
      chunks: [chunk("QS. 2:255", "ayat kursi"), chunk("QS. 2:256", "   ")],
    });
    expect(outcome.kind).toBe("unclear");
    expect(pregate.calls).toHaveLength(0);
    expect(decisionEvent(events).detail).toMatchObject({
      outcome: "unclear",
      reason: "no_passage",
      unattested: ["QS. 2:255-256"],
    });
  });

  it("records unclear for a range that declares three addresses and carries text for two", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1 })));
    const { events, outcome } = await pregateOutcome({
      decider: pregate.decider,
      draft: "Dalilnya QS. 2:255-257 tentang hal ini.",
      chunks: [
        chunk("QS. 2:255", "ayat kursi"),
        chunk("QS. 2:256", ""),
        chunk("QS. 2:257", "ayat berikutnya"),
      ],
    });
    expect(outcome.kind).toBe("unclear");
    expect(pregate.calls).toHaveLength(0);
    expect(decisionEvent(events).detail).toMatchObject({
      outcome: "unclear",
      reason: "no_passage",
      unattested: ["QS. 2:255-257"],
    });
  });

  it("clears a draft whose range is grounded", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1 })));
    const reviewer = countingReviewer();
    const out = await review(
      { decider: pregate.decider, provider: reviewer.provider as never },
      "Ayat Kursi adalah QS. 2:255-256.",
      [chunk("QS. 2:255", "ayat kursi"), chunk("QS. 2:256", "ayat berikutnya")],
    );
    expect(reviewer.calls()).toBe(1);
    expect(decisionEvent(out.events).detail.outcome).toBe("cleared");
    // What the vendor was shown: every address of the range, each with its text.
    const state = pregate.calls[0]?.state as { citations: RequestCitation[] };
    expect(state.citations[0]?.passages).toEqual([
      { address: "QS. 2:255", text: "ayat kursi" },
      { address: "QS. 2:256", text: "ayat berikutnya" },
    ]);
  });

  it("refuses a range whose declared addresses are not in context, before any screen", async () => {
    // The fail-closed direction is the deterministic gate's: a range with one
    // address missing refuses, the draft's own text never ships, and the pre-gate
    // is never reached — so it cannot spend on it either.
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1 })));
    const reviewer = countingReviewer();
    const out = await review(
      { decider: pregate.decider, provider: reviewer.provider as never },
      "Ayat Kursi adalah QS. 2:255-256.",
      [chunk("QS. 2:255", "ayat kursi")],
    );
    expect(pregate.calls).toHaveLength(0);
    expect(reviewer.calls()).toBe(0);
    expect(out.events.some((event) => event.kind === "decision")).toBe(false);
    const refusal = out.events.find((event) => event.kind === "refusal");
    if (refusal?.kind !== "refusal") throw new Error("no refusal event recorded");
    expect(refusal.detail?.trigger).toBe("ungrounded_citation");
    expect(out.text).not.toContain("QS. 2:255-256");
  });
});

describe("the work a kitab citation names", () => {
  // The printed labels come from the producer; the address is what the grammar
  // reads inside them. The pre-gate must judge a claim against the passage of
  // the work the draft named, not against another work that prints the address.
  const AL_UMM = formatKitabCitation({ workId: "al-umm", volume: 1, page: 32, bab: "الوضوء" });
  const MUDAWWANA = formatKitabCitation({
    workId: "mudawwana",
    volume: 1,
    page: 32,
    bab: "الوضوء",
  });
  const ADDRESS = "Jilid 1, Hal. 32";
  const umm = chunk(AL_UMM, "matn al-umm");
  const mudawwana = chunk(MUDAWWANA, "matn al-mudawwana");

  it("passes only the named work's passage to the screen", () => {
    for (const [label, text] of [
      [AL_UMM, "matn al-umm"],
      [MUDAWWANA, "matn al-mudawwana"],
    ] as const) {
      const plan = planCitationPregate({
        draft: `Menurut ${label}, tiga hal membatalkan wudu.`,
        chunks: [umm, mudawwana],
      });
      expect(plan?.items, label).toHaveLength(1);
      expect(plan?.items[0]?.label, label).toBe(ADDRESS);
      expect(plan?.items[0]?.passages, label).toEqual([{ address: label, text }]);
    }
  });

  it("leaves a bare shared address unattested, as the gate refuses it", () => {
    const draft = `Menurut ${ADDRESS}, tiga hal membatalkan wudu.`;
    const plan = planCitationPregate({ draft, chunks: [umm, mudawwana] });
    expect(plan?.items[0]?.passages).toEqual([]);
    expect(unattestedLabels(plan?.items ?? [])).toEqual([ADDRESS]);
    expect(validateCitations(draft, [umm, mudawwana]).ungrounded).toEqual([ADDRESS]);
  });

  it("passes no passage for a work the retrieved chunks do not carry", () => {
    const draft = `Menurut ${MUDAWWANA}, tiga hal membatalkan wudu.`;
    const plan = planCitationPregate({ draft, chunks: [umm] });
    expect(plan?.items[0]?.passages).toEqual([]);
    expect(unattestedLabels(plan?.items ?? [])).toEqual([ADDRESS]);
    expect(validateCitations(draft, [umm]).ungrounded).toEqual([ADDRESS]);
  });

  it("passes the passage of a short-title citation", () => {
    const ihya = formatKitabCitation({ workId: "ihya", volume: 4, page: 16 });
    const plan = planCitationPregate({
      draft: "Menurut [Ihya, Jilid 4, Hal. 16], ihya menghidupkan ilmu agama.",
      chunks: [chunk(ihya, "matn ihya")],
    });
    expect(plan?.items[0]?.passages).toEqual([{ address: "Jilid 4, Hal. 16", text: "matn ihya" }]);
    expect(
      validateCitations(`Menurut [Ihya, Jilid 4, Hal. 16], …`, [chunk(ihya)]).grounded,
    ).toEqual(["Jilid 4, Hal. 16"]);
  });

  it("judges two occurrences of one address under different works separately", () => {
    const draft = `Menurut ${AL_UMM}, tiga hal membatalkan wudu, dan ${MUDAWWANA} menyebutkan hal yang sama.`;
    const plan = planCitationPregate({ draft, chunks: [umm, mudawwana] });
    expect(plan?.items.map((item) => item.label)).toEqual([ADDRESS, ADDRESS]);
    expect(plan?.items.map((item) => item.passages)).toEqual([
      [{ address: AL_UMM, text: "matn al-umm" }],
      [{ address: MUDAWWANA, text: "matn al-mudawwana" }],
    ]);
    expect(validateCitations(draft, [umm, mudawwana]).grounded).toEqual([AL_UMM, MUDAWWANA]);
  });
});

describe("named-surah citations through the reviewer stage", () => {
  const label = (ayah: number) => formatQuranCitation({ sourceType: "quran", surah: 2, ayah });
  const QA_DRAFT =
    "QS. al-Baqarah:284 menegaskan bahwa segala yang ada di langit dan bumi milik Allah, " +
    "QS. al-Baqarah:285 menegaskan keimanan kepada Allah dan para utusan-Nya, " +
    "dan QS. al-Baqarah:286 menegaskan Allah tidak membebani seseorang melampaui kesanggupannya.";
  const retrieved = (ayahs: readonly number[]) =>
    ayahs.map((ayah) => chunk(label(ayah), `passage ${ayah}`));

  it("grounds the recorded QA draft spelling against numeric retrieved labels and records the resolution", async () => {
    const pregate = fakeDecider(() => Effect.succeed(noulResult({ c0: 1, c1: 1, c2: 1 })));
    const reviewer = countingReviewer();
    const out = await review(
      { provider: reviewer.provider as never, decider: pregate.decider },
      QA_DRAFT,
      retrieved([284, 285, 286]),
    );
    expect(reviewer.calls()).toBe(1);
    expect(out.text).toContain("QS. al-Baqarah:286");
    expect(out.events.some((event) => event.kind === "refusal")).toBe(false);
    const resolution = out.events.find((event) => event.kind === "citation_resolution");
    expect(
      resolution?.kind === "citation_resolution" ? resolution.detail.resolutions : null,
    ).toEqual([
      { written: "QS. al-Baqarah:284", labels: ["QS. 2:284"] },
      { written: "QS. al-Baqarah:285", labels: ["QS. 2:285"] },
      { written: "QS. al-Baqarah:286", labels: ["QS. 2:286"] },
    ]);
    const decision = decisionEvent(out.events);
    expect(decision.detail.outcome).toBe("cleared");
    expect(decision.detail.items.map((item) => item.key)).toEqual([
      "QS. al-Baqarah:284",
      "QS. al-Baqarah:285",
      "QS. al-Baqarah:286",
    ]);
  });

  it("grounds a 286-only named draft over the numeric 2:286 retrieval", async () => {
    const out = await review(
      { provider: countingReviewer().provider as never },
      "Menurut QS. al-Baqarah:286, Allah tidak membebani seseorang melainkan sesuai kesanggupannya.",
      retrieved([286]),
    );
    expect(out.text).toContain("QS. al-Baqarah:286");
    const resolution = out.events.find((event) => event.kind === "citation_resolution");
    expect(
      resolution?.kind === "citation_resolution" ? resolution.detail.resolutions : null,
    ).toEqual([{ written: "QS. al-Baqarah:286", labels: ["QS. 2:286"] }]);
  });

  it("records a repeated named citation once, so the trace carries one resolution row", async () => {
    const out = await review(
      { provider: countingReviewer().provider as never },
      "Menurut QS. al-Baqarah:286, Allah tidak membebani seseorang melainkan sesuai kesanggupannya, dan QS. al-Baqarah:286 menegaskan hal itu.",
      retrieved([286]),
    );
    expect(out.text).toContain("QS. al-Baqarah:286");
    const resolution = out.events.find((event) => event.kind === "citation_resolution");
    expect(
      resolution?.kind === "citation_resolution" ? resolution.detail.resolutions : null,
    ).toEqual([{ written: "QS. al-Baqarah:286", labels: ["QS. 2:286"] }]);
  });

  it("records no resolution when the retrieved label is the named label the draft wrote", async () => {
    const named = "QS. al-Baqarah:286";
    const out = await review(
      { provider: countingReviewer().provider as never },
      `Menurut ${named}, Allah tidak membebani seseorang melainkan sesuai kesanggupannya.`,
      [chunk(named)],
    );
    expect(out.text).toContain(named);
    expect(out.events.some((event) => event.kind === "citation_resolution")).toBe(false);
  });

  it("refuses the QA draft when one cited address was not retrieved, recording the mapping first", async () => {
    const out = await review({ provider: null }, QA_DRAFT, retrieved([285, 286]));
    expect(out.text).not.toContain("QS. al-Baqarah");
    const refusal = out.events.find((event) => event.kind === "refusal");
    expect(refusal?.kind === "refusal" ? refusal.detail?.trigger : undefined).toBe(
      "ungrounded_citation",
    );
    expect(refusal?.reason).toContain("QS. al-Baqarah:284");
    expect(refusal?.reason).not.toContain("QS. al-Baqarah:286");
    const resolution = out.events.find((event) => event.kind === "citation_resolution");
    expect(
      resolution?.kind === "citation_resolution" ? resolution.detail.resolutions : [],
    ).toHaveLength(3);
    expect(out.events.some((event) => event.kind === "decision")).toBe(false);
  });
});
