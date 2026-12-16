import { describe, expect, it } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { disposePostgresPools } from "../../packages/infra/src/index";
import {
  CITATION_GRAMMAR,
  CITATION_IDENTITY,
  createStagingHarness,
  REFUSAL_MARKERS,
  REPORTED_CITATION_IDENTITY,
} from "../../packages/eval/scripts/staging-harness.mjs";
import { DEFAULT_REFUSALS } from "../../packages/kajianq-domain/src/chat-reviewer";
import { QUOTE_EQUIVALENCES } from "../../packages/kajianq-domain/src/chat-quote-equivalences";
import {
  addressesNamedByLabel,
  citationCandidatesIn,
  normalizeCitationLabel,
} from "../../packages/kajianq-domain/src/index";
import { citationValidity } from "../../packages/eval/src/scorers";
import { scoreQuestion } from "../../packages/eval/src/harness";
import {
  CitationGrammarError,
  requireCitationGrammar,
} from "../../packages/eval/src/citation-grammar";

/**
 * The shared staging bootstrap: `eval:run` and `eval:smoke` both build their
 * seams from this one module, so the two entry points cannot drift. The Neon
 * connection itself needs staging secrets, so what is pinned here is the refusal
 * markers, which must stay in step with the domain pack's own refusal text. A
 * script-side copy that disagreed with the pipeline would make the harness score
 * a real refusal as a failure (or a failure as a refusal).
 */
describe("REFUSAL_MARKERS (shared staging harness)", () => {
  it("matches the domain pack's refusal text for both languages", () => {
    expect(REFUSAL_MARKERS).toContain(DEFAULT_REFUSALS.id);
    expect(REFUSAL_MARKERS).toContain(DEFAULT_REFUSALS.en);
  });

  it("carries no empty marker (an empty string matches every answer)", () => {
    for (const marker of REFUSAL_MARKERS) {
      expect(marker.trim()).not.toBe("");
    }
  });

  it("is the only refusal-marker literal in the eval scripts", () => {
    // The drift this prevents: two copies of the markers, one per CLI. Both
    // entry points must import the constant rather than restate it.
    for (const script of ["eval-run.mjs", "eval-smoke.mjs"]) {
      const source = readFileSync(resolve(process.cwd(), "packages/eval/scripts", script), "utf8");
      expect(source).toContain("createStagingHarness");
      expect(source).not.toMatch(/const REFUSAL_MARKERS\s*=/);
      expect(source).not.toMatch(/could not find adequate evidence/);
    }
  });
});

/**
 * The composition root's citation grammar. `staging-harness.mjs` is JavaScript,
 * so the engine's required `CitationGrammar.addressesNamedBy` cannot be enforced
 * by the type system there: deleting the one property line that injects it would
 * compile and pass every package test while the scorer silently scores a
 * grounded range 0 on the frame path. The declaration is therefore pinned here —
 * **identity with the domain pack's own function**, not a stub — and the engine's
 * grammar entry is exercised through the real composition root.
 */
describe("CITATION_GRAMMAR (shared staging harness)", () => {
  it("injects the domain pack's own functions, the naming declaration included", () => {
    expect(CITATION_GRAMMAR.normalizeLabel).toBe(normalizeCitationLabel);
    expect(CITATION_GRAMMAR.labelsInText).toBe(citationCandidatesIn);
    expect(CITATION_GRAMMAR.addressesNamedBy).toBe(addressesNamedByLabel);
  });

  it("passes the engine's grammar entry, which refuses the same object without it", () => {
    expect(() => requireCitationGrammar(CITATION_GRAMMAR)).not.toThrow();
    const { addressesNamedBy: omitted, ...withoutDeclaration } = CITATION_GRAMMAR;
    expect(omitted).toBeTypeOf("function");
    expect(() => requireCitationGrammar(withoutDeclaration)).toThrow(/addressesNamedBy/);
  });

  it("refuses the composition root's declaration when it answers the wrong shape", () => {
    // The two slips the `.mjs` injector can make while the member stays present: a
    // dropped `return` and returning the label itself. Both must fail as the
    // engine's typed error, not as a bare TypeError from inside the comparison.
    for (const malformed of [
      { ...CITATION_GRAMMAR, addressesNamedBy: () => undefined },
      { ...CITATION_GRAMMAR, addressesNamedBy: (label) => label },
    ]) {
      expect(() =>
        citationValidity(["QS. 2:255"], "Dalilnya QS. 2:255-256 tentang hal ini.", {
          grammar: malformed,
        }),
      ).toThrow(CitationGrammarError);
    }
  });

  it("names a range's whole address list through the real domain declaration", () => {
    expect(CITATION_GRAMMAR.addressesNamedBy("QS. 2:255-256")).toEqual(["QS. 2:255", "QS. 2:256"]);
  });

  it("reads a printed label as the address it embeds, so the no-frame path credits it", () => {
    // The gate accepts a work's printed label when a draft names that work; a
    // trace with no citations frame compares that accepted label with the
    // answer's evidence, so the injected declaration answers with the address
    // inside the label. Without this read the whole label is the evidence and a
    // required address scores 0 with no frame.
    const printed = "Al-Mudawwana, Imam Sahnun, Jilid 1, Hal. 32, Bab الوضوء";
    expect(CITATION_GRAMMAR.addressesNamedBy(printed)).toEqual(["Jilid 1, Hal. 32"]);
    const events = [
      {
        kind: "review",
        stage: "reviewer",
        detail: { verdict: "{}", grounded: [printed] },
      },
    ];
    expect(
      citationValidity(["Jilid 1, Hal. 32"], `Menurut ${printed}, tiga hal membatalkan wudu.`, {
        events,
        grammar: CITATION_GRAMMAR,
      }),
    ).toBe(1);
  });

  it("scores a grounded range 1 on the frame, events and text paths", () => {
    const answer = "Dalilnya QS. 2:255-256 tentang hal ini.";
    const frame = { citations: [{ label: "QS. 2:255-256" }] };
    const events = [
      {
        kind: "review",
        stage: "reviewer",
        detail: { verdict: "{}", grounded: ["QS. 2:255", "QS. 2:256"] },
      },
    ];
    expect(citationValidity(["QS. 2:255"], answer, { frame, grammar: CITATION_GRAMMAR })).toBe(1);
    expect(citationValidity(["QS. 2:256"], answer, { grammar: CITATION_GRAMMAR })).toBe(1);
    expect(citationValidity(["QS. 2:255"], answer, { events, grammar: CITATION_GRAMMAR })).toBe(1);
  });

  it("delivers the grammar from the real composition root, not only declares it (review T2)", async () => {
    // This pins the grammar's DELIVERY, not only its declaration: deleting the
    // one `citationGrammar: CITATION_GRAMMAR,` line from `createStagingHarness`
    // still compiles, so the assertion is behavioural and reads the harness the
    // CLIs actually receive — what it returns must be the grammar, by identity,
    // and it must still answer a naming question through the scorer. The URL is
    // never dialled — `resolvePostgresStore` builds a lazy pool, so no staging
    // secret is needed here — and the memoized pool is released below so the run
    // does not leak a handle.
    const harness = await createStagingHarness(
      { databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused" },
      {},
    );
    try {
      expect(harness.citationGrammar).toBe(CITATION_GRAMMAR);
      // Through the harness's OWN reference, not the module constant: a dropped
      // delivery is `undefined` here, and the scorer's documented no-grammar
      // degradation then scores the marker spelling 0.
      const delivered = harness.citationGrammar;
      expect(delivered.addressesNamedBy("QS. 2:255-256")).toEqual(["QS. 2:255", "QS. 2:256"]);
      expect(citationValidity(["QS. 1:2"], "… Q.S. 1:2 …", { grammar: delivered })).toBe(1);
      expect(citationValidity(["QS. 1:2"], "… Q.S. 1:2 …", { grammar: delivered })).not.toBe(0);
    } finally {
      await disposePostgresPools();
    }
  });

  it("forwards the harness's grammar into the scorer in both eval CLIs (review T2)", () => {
    // The second half of the delivery: the harness can hold the grammar and
    // both entry points still drop it on the floor. They are `#!/usr/bin/env
    // bun` scripts that connect to staging on import, so the pass-through is
    // pinned where it lives — the same instrument this file already uses for
    // the refusal-marker drift between the two CLIs.
    for (const script of ["eval-run.mjs", "eval-smoke.mjs"]) {
      const source = readFileSync(resolve(process.cwd(), "packages/eval/scripts", script), "utf8");
      expect(source).toMatch(/citationGrammar:\s*harness\.citationGrammar,/);
    }
  });
});

/**
 * The composition root's chunk-metadata join. The trace carries chunk ids only,
 * so address recall reads the chunk's `citation` metadata through this resolver;
 * a dropped delivery would leave every required citation at 0 while type recall
 * still read 1.000.
 */
describe("citationOf (shared staging harness)", () => {
  it("delivers the citation-label resolver from the real composition root", async () => {
    const harness = await createStagingHarness(
      { databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused" },
      {},
    );
    try {
      expect(harness.citationOf).toBeTypeOf("function");
      // Nothing is loaded yet: an unresolved chunk has no label, never a guess.
      expect(harness.citationOf("not-loaded-yet")).toBeUndefined();
    } finally {
      await disposePostgresPools();
    }
  });

  it("forwards the resolver into the scorer in both eval CLIs", () => {
    for (const script of ["eval-run.mjs", "eval-smoke.mjs"]) {
      const source = readFileSync(resolve(process.cwd(), "packages/eval/scripts", script), "utf8");
      expect(source).toMatch(/citationOf:\s*harness\.citationOf,/);
    }
  });
});

/**
 * The composition root's Matn identity resolver. The harness is JavaScript, so
 * the engine's optional `citationIdentity` cannot be enforced by the type
 * system there: deleting the one property line that hands it to the CLIs would
 * compile and pass every package test while the release gate silently reverted
 * to exact-row scoring — a parallel narration of the required hadith then
 * scores 0. It is therefore pinned here, like the grammar: the delivery by
 * identity, the map's own behaviour through the delivered reference, and the
 * pass-through in both CLI sources.
 */
describe("CITATION_IDENTITY (shared staging harness)", () => {
  const frameOf = (labels) => ({ citations: labels.map((label) => ({ label })) });

  it("resolves a mapped pair of parallel chains to one identity, and nothing else", () => {
    const identity = CITATION_IDENTITY.identityOf("HR. Bukhari no. 191");
    expect(identity).not.toBeNull();
    // The map's own equivalence: 186 and 191 narrate the same report, so the
    // resolver answers the same identity for both — a plain identity function
    // (each label its own key) fails this.
    expect(CITATION_IDENTITY.identityOf("HR. Bukhari no. 186")).toBe(identity);
  });

  it("resolves a label outside the map to null — the fail-closed state", () => {
    expect(CITATION_IDENTITY.identityOf("HR. Bukhari no. 99999")).toBeNull();
  });

  it("delivers the identity from the real composition root, not only declares it", async () => {
    // Behavioural, through the harness's OWN reference: a dropped delivery is
    // `undefined`, and the scorer's documented no-identity degradation then
    // keeps the exact-label comparison and scores the parallel narration 0. The
    // URL is never dialled — `resolvePostgresStore` builds a lazy pool — and the
    // memoized pool is released below so the run does not leak a handle.
    const harness = await createStagingHarness(
      { databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused" },
      {},
    );
    try {
      expect(harness.citationIdentity).toBe(CITATION_IDENTITY);
      const identity = harness.citationIdentity;
      const frame = frameOf(["HR. Bukhari no. 186"]);
      // The same evidence, with and without the delivery: only the delivered
      // resolver scores the parallel narration present.
      expect(
        citationValidity(["HR. Bukhari no. 191"], "", {
          frame,
          grammar: harness.citationGrammar,
          identity,
        }),
      ).toBe(1);
      expect(
        citationValidity(["HR. Bukhari no. 191"], "", { frame, grammar: harness.citationGrammar }),
      ).toBe(0);
      // A required label the map does not carry stays unmatched — the scorer
      // never guesses an identity for it.
      expect(
        citationValidity(["HR. Bukhari no. 99999"], "", {
          frame,
          grammar: harness.citationGrammar,
          identity,
        }),
      ).toBe(0);
    } finally {
      await disposePostgresPools();
    }
  });

  it("forwards the harness's identity into the scorer in both eval CLIs", () => {
    // The second half of the delivery: the harness can hold the identity and
    // both entry points still drop it on the floor. They are `#!/usr/bin/env
    // bun` scripts that connect to staging on import, so the pass-through is
    // pinned where it lives — the same instrument this file already uses for
    // the grammar and the refusal-marker drift between the two CLIs.
    for (const script of ["eval-run.mjs", "eval-smoke.mjs"]) {
      const source = readFileSync(resolve(process.cwd(), "packages/eval/scripts", script), "utf8");
      expect(source).toMatch(/citationIdentity:\s*harness\.citationIdentity,/);
    }
  });
});

/**
 * The composition root's REPORTED identity delivery. The reported block reads the
 * gate's own resolver; the harness is JavaScript and `reportedCitationIdentity` is
 * optional, so deleting the one property line that hands it to the CLIs compiles and
 * leaves every package test green: the scorer then writes no reported block, and a
 * run that should publish the identity-satisfied figure silently publishes none. The
 * seam is pinned here like the gate resolver — the same resolver instance, the
 * delivery by identity, the counterfactual the block reports, and the pass-through in
 * both CLI sources — because the reported figure exists only if this delivery does.
 */
describe("REPORTED_CITATION_IDENTITY (shared staging harness)", () => {
  const frameOf = (labels) => ({ citations: labels.map((label) => ({ label })) });

  it("reads the signed same-ruling groups through the gate's own resolver", () => {
    // The reported delivery is the gate resolver itself, so a future divergence is
    // an edit rather than a second relation list.
    expect(REPORTED_CITATION_IDENTITY).toBe(CITATION_IDENTITY);
    // Bukhari 1108 and Nasai 598 state one ruling, not one report: the signed
    // relation lets the gate accept 598 beside 1108.
    const sameRuling = REPORTED_CITATION_IDENTITY.identityOf("HR. Nasai no. 598");
    expect(CITATION_IDENTITY.identityOf("HR. Nasai no. 598")).toBe(sameRuling);
    expect(sameRuling).not.toBeNull();
    expect(sameRuling).toBe(REPORTED_CITATION_IDENTITY.identityOf("HR. Bukhari no. 1108"));
    expect(REPORTED_CITATION_IDENTITY.identityOf("HR. Bukhari no. 191")).toBe(
      CITATION_IDENTITY.identityOf("HR. Bukhari no. 191"),
    );
  });

  it("delivers the reported resolver from the real composition root", async () => {
    // Behavioural, through the harness's OWN reference: a dropped delivery is
    // `undefined`, and the same evidence then reads 0 under either resolver.
    const harness = await createStagingHarness(
      { databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused" },
      {},
    );
    try {
      expect(harness.reportedCitationIdentity).toBe(REPORTED_CITATION_IDENTITY);
      const delivered = harness.reportedCitationIdentity;
      const frame = frameOf(["HR. Nasai no. 598"]);
      expect(
        citationValidity(["HR. Bukhari no. 1108"], "", {
          frame,
          grammar: harness.citationGrammar,
          identity: delivered,
        }),
      ).toBe(1);
      // Both delivered references read the signed relation, so the same evidence
      // is valid through either; the delivery is what the CLIs need.
      expect(
        citationValidity(["HR. Bukhari no. 1108"], "", {
          frame,
          grammar: harness.citationGrammar,
          identity: harness.citationIdentity,
        }),
      ).toBe(1);
    } finally {
      await disposePostgresPools();
    }
  });

  it("writes the reported block through the delivered resolver", async () => {
    // The end-to-end seam: a gate-red row whose reported reading is green — the
    // required address was never retrieved, but a signed same-report identity was.
    // Dropping the delivery writes no block, so the assertion fails instead of
    // publishing the gate's number under the reported name.
    const harness = await createStagingHarness(
      { databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused" },
      {},
    );
    try {
      const question = {
        id: "gs-v0-006",
        question: "Bagaimana shalat dalam perjalanan?",
        language: "id",
        expectedSourceTypes: ["primary"],
        requiredCitations: ["HR. Bukhari no. 1108"],
        expectedBehavior: "answer",
      };
      const events = [
        { kind: "retrieval", stage: "retriever", detail: { chunks: [{ id: "c0" }] } },
      ];
      const scored = scoreQuestion(
        question,
        "",
        events,
        {
          sourceTypeOf: () => "primary",
          citationOf: (id) => (id === "c0" ? "HR. Bukhari no. 1110" : undefined),
          refusalMarkers: [],
          citationGrammar: harness.citationGrammar,
          citationIdentity: harness.citationIdentity,
          reportedCitationIdentity: harness.reportedCitationIdentity,
        },
        frameOf(["HR. Bukhari no. 1110"]),
      );
      // The gate stays red on the exact address this frame never retrieved; the
      // reported block reads the identity as satisfying the address leg. That
      // difference is the figure this seam publishes.
      expect(scored.passed).toBe(false);
      expect(scored.identitySatisfied).toEqual({
        citationAddressRecall: 1,
        citationValidity: 1,
        passed: true,
      });
    } finally {
      await disposePostgresPools();
    }
  });

  it("forwards the harness's reported resolver into the scorer in both eval CLIs", () => {
    for (const script of ["eval-run.mjs", "eval-smoke.mjs"]) {
      const source = readFileSync(resolve(process.cwd(), "packages/eval/scripts", script), "utf8");
      expect(source).toMatch(/reportedCitationIdentity:\s*harness\.reportedCitationIdentity,/);
    }
  });
});

/**
 * The composition root's quote-equivalences seam. `staging-harness.mjs` is
 * JavaScript and `HarnessDeps.quoteEquivalences` is optional, so deleting the
 * one `quoteEquivalences: QUOTE_EQUIVALENCES,` property still compiles and
 * leaves every package test green while the Indonesian epithet fold silently
 * reverts to a paraphrase: an honest "Maha Perkasa" quotation of a chunk's
 * "Mahaperkasa" then scores 0. The delivery is therefore pinned here, like the
 * citation grammar's: identity with the domain module's own list, the scorer's
 * result through the delivered reference, and the pass-through in both CLI
 * sources.
 */
describe("QUOTE_EQUIVALENCES (shared staging harness)", () => {
  const QUESTION = {
    id: "gs-v0-quote-equivalence",
    question: "Bagaimana sifat Allah?",
    language: "id",
    expectedSourceTypes: ["primary"],
    requiredCitations: ["QS. 59:23"],
    expectedBehavior: "answer",
  };
  const FRAME = {
    citations: [
      {
        label: "QS. 59:23",
        translation: "Dialah Allah Yang Mahaperkasa lagi Maha Bijaksana.",
      },
    ],
  };
  const DEPS = {
    sourceTypeOf: () => "primary",
    citationOf: () => "QS. 59:23",
    refusalMarkers: [],
  };
  const ANSWER = 'Dialah "Maha Perkasa lagi Maha Bijaksana" (QS. 59:23).';

  it("delivers the domain module's equivalences from the real composition root", async () => {
    // Behavioural, through the harness's OWN reference: a dropped delivery is
    // `undefined`, and the scorer then applies only its generic fold, under
    // which the spaced epithet does not reproduce the chunk's joined spelling.
    // The URL is never dialled — `resolvePostgresStore` builds a lazy pool — and
    // the memoized pool is released below so the run does not leak a handle.
    const harness = await createStagingHarness(
      { databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused" },
      {},
    );
    try {
      expect(harness.quoteEquivalences).toBe(QUOTE_EQUIVALENCES);
      const delivered = harness.quoteEquivalences;
      expect(
        scoreQuestion(QUESTION, ANSWER, [], { ...DEPS, quoteEquivalences: delivered }, FRAME)
          .quoteFidelity,
      ).toBe(1);
      // The same evidence without the delivery is a paraphrase to the scorer.
      expect(scoreQuestion(QUESTION, ANSWER, [], DEPS, FRAME).quoteFidelity).toBe(0);
    } finally {
      await disposePostgresPools();
    }
  });

  it("forwards the harness's equivalences into the scorer in both eval CLIs", () => {
    // The second half of the delivery: the harness can hold the equivalences and
    // both entry points still drop them on the floor. They are `#!/usr/bin/env
    // bun` scripts that connect to staging on import, so the pass-through is
    // pinned where it lives — the same instrument this file already uses for the
    // grammar, the identity and the refusal-marker drift between the two CLIs.
    for (const script of ["eval-run.mjs", "eval-smoke.mjs"]) {
      const source = readFileSync(resolve(process.cwd(), "packages/eval/scripts", script), "utf8");
      expect(source).toMatch(/quoteEquivalences:\s*harness\.quoteEquivalences,/);
    }
  });
});

/**
 * The smoke's coverage wiring. `selectSmokeSubset` enforces the required classes
 * and the held-out ids internally, but its caller is a `.mjs` entry typecheck
 * never sees: deleting the `requiredTags` argument would drop both product
 * classes, and deleting the `exclude` argument would sample the held-out cases
 * again, while every runtime suite stayed green — the selector's own tests pass
 * the arguments directly. The printed plan's held-out line must also come from
 * the selection, not a second copy of the caller's constant. The wiring is
 * therefore pinned in the source, the same instrument this file uses for the
 * citation-grammar pass-through.
 */
describe("the smoke's coverage wiring", () => {
  it("passes the coverage classes and the held-out ids to the selector", () => {
    const source = readFileSync(
      resolve(process.cwd(), "packages/eval/scripts/eval-smoke.mjs"),
      "utf8",
    );
    expect(source).toContain("requiredTags: SMOKE_COVERAGE_TAGS");
    expect(source).toContain("exclude: SMOKE_HELD_OUT_IDS");
    // One source of truth for the printed list: the selection, not the input.
    expect(source).toContain("formatSmokePlan(selection, fixture)");
    expect(source).not.toContain("SMOKE_HELD_OUT_IDS.join");
  });

  it("reports address recall in the smoke without gating on it, and keeps the eval gate", () => {
    // A held-out sample must not redden a deploy on a known-unfixed retrieval
    // gap, so the deployed smoke turns the address gate off and prints the misses
    // its own scoring produced; the full eval keeps the conjunct. Both are one
    // line in a `.mjs` entry typecheck never sees, hence the source pin.
    const smoke = readFileSync(
      resolve(process.cwd(), "packages/eval/scripts/eval-smoke.mjs"),
      "utf8",
    );
    const run = readFileSync(resolve(process.cwd(), "packages/eval/scripts/eval-run.mjs"), "utf8");
    expect(smoke).toContain("gateAddressRecall: false");
    expect(smoke).toContain("reportAddressMisses: true");
    // No caller-supplied miss list: the summary derives the line from the run.
    expect(smoke).not.toContain("ADDRESS_RECALL_TRACKED_MISSES");
    expect(smoke).not.toMatch(/trackedAddressMisses\s*:/);
    expect(run).not.toContain("gateAddressRecall");

    // The summary call's inputs, pinned whole. A hand list can only reach the
    // printed line through an argument, so the exact option set is the pin —
    // whatever a list or its option would be named — and a spread would carry
    // keys past the list. `reportAddressMisses: true` is the only reporting input.
    expect(smoke.match(/printSummary\(/g)).toHaveLength(1);
    const summaryCall = /printSummary\("eval:smoke",\s*\{([\s\S]*?)\n\}\);/.exec(smoke);
    expect(summaryCall).not.toBeNull();
    const summaryInputs = (summaryCall?.[1] ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("//"));
    expect(summaryInputs.map((entry) => entry.split(":")[0].replace(/,$/, ""))).toEqual([
      "runId",
      "result",
      "costMicroUsd",
      "questions",
      "reportAddressMisses",
    ]);
    expect(summaryInputs).toContain("reportAddressMisses: true,");
    expect(summaryCall?.[1]).not.toContain("...");
  });

  it("takes the question count from the run result in both CLIs", () => {
    // The caller hands the harness its questions; the harness reports the count it
    // was handed in `asked`, and both commands read that number for the summary
    // and the verdict. No caller-supplied count may remain to disagree with it.
    const smoke = readFileSync(
      resolve(process.cwd(), "packages/eval/scripts/eval-smoke.mjs"),
      "utf8",
    );
    const run = readFileSync(resolve(process.cwd(), "packages/eval/scripts/eval-run.mjs"), "utf8");
    expect(smoke).not.toContain("questionCount");
    expect(run).not.toContain("questionCount");
  });
});
