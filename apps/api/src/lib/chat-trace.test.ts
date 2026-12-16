import { describe, expect, it } from "vite-plus/test";
import * as v from "valibot";
import {
  ChatTraceFrameSchema,
  DECISION_SCREEN_REASONS,
  type ChatTraceChunk,
  type Trace,
} from "@app/contracts";
import type { DocChildById } from "@app/infra";
import { runStoreEffect } from "@app/kajianq-domain";
import { createMemoryRagStore } from "@app/kajianq-domain/test-utils/memory-rag-store";
import { deriveCitationsFrame } from "./chat-citations";
import {
  chunkFetcher,
  citedSourcesOf,
  deriveTraceFrame,
  traceChunkIds,
  traceChunkRefs,
  traceRefused,
} from "./chat-trace";

/** The frame is derived from the persisted trace's typed events, never invented: refs in
 * dedup order, verbatim scores and model ids, and no fabricated title for an unresolved row. */

function traceOf(
  refs: {
    id: string;
    score?: number;
    rankDense?: number;
    rankSparse?: number;
    rerankScore?: number;
    origin?: string;
  }[],
  extra: Trace["events"] = [],
): Trace {
  return {
    id: "t1",
    createdAt: 1,
    events: [
      ...extra,
      {
        stage: "retriever" as const,
        kind: "retrieval" as const,
        detail: { chunks: refs },
        at: 5,
      },
    ],
  };
}

function chunkRow(
  id: string,
  parentTitle: string,
  parentMetadata: Record<string, unknown> | null = null,
): DocChildById {
  return {
    id,
    parentId: `parent-${id}`,
    textRaw: "raw",
    textAr: "النص العربي",
    textId: null,
    citation: {},
    embeddingPrimary: null,
    embeddingFallback: null,
    ordinal: 0,
    metadata: {},
    createdAt: 0,
    parentTitle,
    parentMetadata,
  };
}

const derive = (trace: Trace, rows: readonly DocChildById[], citedSources: ChatTraceChunk[] = []) =>
  deriveTraceFrame({
    trace,
    messageId: "m1",
    chunksById: new Map(rows.map((r) => [r.id, r])),
    citedSources,
  });

const INTENT = {
  stage: "router" as const,
  kind: "intent" as const,
  detail: { intent: "ruling", confidence: 0.87 },
  at: 0,
};
const SUBQ = (text: string) => ({
  stage: "router" as const,
  kind: "subquery" as const,
  detail: { text },
  at: 1,
});
const COST = (modelId: string) => ({
  modelId,
  tokensIn: 10,
  tokensOut: 5,
  latencyMs: 100,
  costMicroUsd: 7,
});
const CALL = (modelId: string) => ({
  stage: "generator" as const,
  kind: "llm_call" as const,
  cost: COST(modelId),
  at: 3,
});

describe("traceChunkIds / traceChunkRefs", () => {
  it("dedup by id, first ref wins (retrieval order)", () => {
    const trace = traceOf(
      [{ id: "c1", score: 0.5 }],
      [
        {
          stage: "retriever",
          kind: "retrieval",
          detail: {
            chunks: [
              { id: "c1", score: 0.1 },
              { id: "c2", score: 0.2 },
            ],
          },
          at: 9,
        },
      ],
    );
    expect(traceChunkIds(trace)).toEqual(["c1", "c2"]);
    expect(traceChunkRefs(trace)[0]?.score).toBe(0.1);
  });
});

describe("deriveTraceFrame — the top layer", () => {
  it("lists the cited sources it is given, in citation order, verbatim", () => {
    const cited: ChatTraceChunk[] = [
      { id: "c1", label: "QS. 2:255", source: "Al-Baqarah" },
      { id: "c2", label: "HR. Malik no. 18", source: "Al-Muwatta" },
    ];
    const frame = derive(
      traceOf([{ id: "c2" }, { id: "c1" }]),
      [chunkRow("c1", "Al-Baqarah"), chunkRow("c2", "Al-Muwatta")],
      cited,
    );
    expect(frame.sources).toEqual(cited);
  });

  it("never lists a consulted passage the answer did not cite", () => {
    // The consulted set stays in the technical layer; the top layer is the
    // answer's final references only.
    const frame = derive(
      traceOf([{ id: "c1" }, { id: "ghost" }]),
      [chunkRow("c1", "Al-Baqarah")],
      [{ id: "c1", label: "QS. 2:255", source: "Al-Baqarah" }],
    );
    expect(frame.sources.map((source) => source.id)).toEqual(["c1"]);
    expect(frame.technical.chunks.map((chunk) => chunk.id)).toEqual(["c1", "ghost"]);
  });

  it("a pure refusal's trace has no retrieval events, so the panel is legitimately empty", () => {
    // A hybrid refusal is the same decision over a trace that still carries the
    // partial answer's refs; its panel is populated (chat-citations.test.ts).
    const refusal: Trace = {
      id: "t2",
      createdAt: 1,
      events: [
        {
          stage: "reviewer",
          kind: "refusal",
          reason: "tidak menemukan dalil yang memadai",
          detail: { trigger: "generator_refusal" },
          at: 1,
        },
      ],
    };
    const frame = derive(refusal, []);
    expect(frame.sources).toEqual([]);
    expect(frame.technical.chunks).toEqual([]);
    expect(frame.technical.models).toEqual([]);
  });
});

describe("traceRefused — the refusal decision's one reader (#436)", () => {
  it("reads the trace's refusal event, and only that", () => {
    const refusal: Trace["events"][number] = {
      stage: "reviewer",
      kind: "refusal",
      detail: { trigger: "generator_refusal" },
      reason: "generator emitted the canonical insufficiency refusal",
      at: 3,
    };
    expect(traceRefused(traceOf([]))).toBe(false);
    expect(traceRefused(traceOf([], [refusal]))).toBe(true);
    expect(traceRefused(traceOf([{ id: "c1" }], [refusal]))).toBe(true);
  });

  it("is true for a run's own decline, which no reviewer judged", () => {
    // A route carrying no question is declined by the runner: the delivered text
    // is product copy with no model behind it, so the frame must flag it exactly
    // as it flags a refusal — the client renders the record, it does not
    // reconstruct which stage wrote the text.
    const decline: Trace["events"][number] = {
      stage: "generator",
      kind: "refusal",
      detail: { trigger: "content_free_decline" },
      reason: "the route carries no question, so no answer is generated for it",
      at: 3,
    };
    expect(traceRefused(traceOf([], [decline]))).toBe(true);
  });
});

describe("deriveTraceFrame — the technical layer", () => {
  it("carries intent, confidence, sub-queries, scores, and distinct model ids", () => {
    const frame = derive(
      traceOf(
        [{ id: "c1", score: 0.03125, rankDense: 1, rankSparse: 3 }],
        [
          INTENT,
          SUBQ("ayat kursi"),
          SUBQ("QS 2:255 terjemahan"),
          CALL("model-a"),
          CALL("model-b"),
          CALL("model-a"),
        ],
      ),
      [chunkRow("c1", "Al-Baqarah")],
    );
    expect(frame.technical.intent).toBe("ruling");
    expect(frame.technical.confidence).toBe(0.87);
    expect(frame.technical.subQueries).toEqual(["ayat kursi", "QS 2:255 terjemahan"]);
    expect(frame.technical.chunks).toEqual([
      {
        id: "c1",
        source: "Al-Baqarah",
        parentId: "parent-c1",
        score: 0.03125,
        rankDense: 1,
        rankSparse: 3,
      },
    ]);
    expect(frame.technical.models).toEqual([
      { id: "model-a", roles: ["generator"] },
      { id: "model-b", roles: ["generator"] },
    ]);
  });

  it("labels each model with the roles its calls served, deduped, in first-call order", () => {
    const frame = derive(
      traceOf(
        [],
        [
          { stage: "router", kind: "llm_call", cost: COST("router-model"), at: 1 },
          {
            stage: "retriever",
            kind: "llm_call",
            detail: { purpose: "embed" },
            cost: COST("embed-model"),
            at: 2,
          },
          {
            stage: "retriever",
            kind: "llm_call",
            detail: { purpose: "rerank" },
            cost: COST("decider-model"),
            at: 3,
          },
          { stage: "generator", kind: "llm_call", cost: COST("generator-model"), at: 4 },
          {
            stage: "reviewer",
            kind: "llm_call",
            detail: { purpose: "citation_support" },
            cost: COST("decider-model"),
            at: 5,
          },
        ],
      ),
      [],
    );
    expect(frame.technical.models).toEqual([
      { id: "router-model", roles: ["router"] },
      { id: "embed-model", roles: ["embedding"] },
      { id: "decider-model", roles: ["reranker", "citation_check"] },
      { id: "generator-model", roles: ["generator"] },
    ]);
  });

  it("omits intent and confidence when the trace recorded none (older traces stay readable)", () => {
    const frame = derive(traceOf([], [CALL("model-a")]), []);
    expect(frame.technical).toEqual({
      subQueries: [],
      chunks: [],
      models: [{ id: "model-a", roles: ["generator"] }],
    });
    expect("intent" in frame.technical).toBe(false);
  });

  it("projects a chunk ref's `origin` label into the technical layer (A1)", () => {
    // An expansion chunk has no score or ranks, so this label is the only "why" on the frame.
    const frame = derive(
      traceOf([
        { id: "c1", score: 0.5, rankDense: 1 },
        { id: "c7", origin: "scope_expansion" },
      ]),
      [chunkRow("c1", "Al-Muwatta"), chunkRow("c7", "QS. 1")],
    );
    expect(frame.technical.chunks).toEqual([
      { id: "c1", source: "Al-Muwatta", parentId: "parent-c1", score: 0.5, rankDense: 1 },
      { id: "c7", source: "QS. 1", parentId: "parent-c7", origin: "scope_expansion" },
    ]);
    // The top layer stays plain language: the cited source, no machinery.
    expect(frame.sources).toEqual([]);
  });

  it("projects a chunk ref's rerankScore beside the fused score (A5)", () => {
    // The list is in reranked order, so the number that explains the order must
    // reach the panel: the fused score alone would contradict it.
    const frame = derive(
      traceOf([
        { id: "c2", score: 0.031, rerankScore: 0.71 },
        { id: "c1", score: 0.03, rerankScore: 0.08 },
      ]),
      [chunkRow("c1", "Al-Baqarah"), chunkRow("c2", "Al-Muwatta")],
    );
    expect(frame.technical.chunks).toEqual([
      { id: "c2", source: "Al-Muwatta", parentId: "parent-c2", score: 0.031, rerankScore: 0.71 },
      { id: "c1", source: "Al-Baqarah", parentId: "parent-c1", score: 0.03, rerankScore: 0.08 },
    ]);
    // The top layer stays plain language: this derivation is given no cited
    // sources, so it lists nothing with a score or a rerank probability.
    expect(frame.sources).toEqual([]);
    expect(v.safeParse(ChatTraceFrameSchema, frame).success).toBe(true);
  });

  it("derives a pre-change frame (no `origin` anywhere) that still parses against the contract", () => {
    // A trace persisted before the field existed renders no origin key and still
    // parses against the contract.
    const frame = derive(traceOf([{ id: "c1", score: 0.5, rankDense: 1, rankSparse: 2 }]), [
      chunkRow("c1", "Al-Baqarah"),
    ]);
    expect("origin" in (frame.technical.chunks[0] ?? {})).toBe(false);
    const parsed = v.safeParse(ChatTraceFrameSchema, frame);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.output.technical.chunks[0]?.origin).toBeUndefined();
  });
});

describe("chunkFetcher", () => {
  it("binds the store seam through the bridge (a wrong call fails to compile)", async () => {
    const { runStoreEffect } = await import("@app/kajianq-domain");
    const { createMemoryRagStore } =
      await import("@app/kajianq-domain/test-utils/memory-rag-store");
    const store = createMemoryRagStore();
    const parentId = await runStoreEffect<string>(
      store.insertDocParent({ sourceKey: "quran/2", title: "Al-Baqarah", metadata: {} }),
    );
    const childId = await runStoreEffect<string>(
      store.insertDocChild({
        parentId,
        textRaw: "raw",
        textAr: "النص",
        textId: null,
        citation: {},
        embeddingPrimary: null,
        embeddingFallback: null,
        ordinal: 0,
        metadata: {},
      } as never),
    );
    const fetch = chunkFetcher(store, runStoreEffect);
    const rows = await fetch([childId]);
    expect(rows[0]?.parentTitle).toBe("Al-Baqarah");
  });
});

/**
 * The routing block is the persisted `source_routing` event's typed detail,
 * projected verbatim. `sources` non-empty = the route restricted the corpus to
 * those sources; an EMPTY list = it did not restrict; the block absent = the trace
 * recorded no routing decision.
 */
describe("the routing decision in the technical layer", () => {
  const routingEvent = (sources: string[], filters: Record<string, string[]>) =>
    ({
      stage: "router" as const,
      kind: "source_routing" as const,
      detail: { sources, filters },
      at: 2,
    }) satisfies Trace["events"][number];

  it("projects the source selection and the filter record verbatim", () => {
    const frame = deriveTraceFrame({
      trace: traceOf(
        [{ id: "c1" }],
        [routingEvent(["src_a", "src_b"], { dim_a: ["v1"], dim_b: ["v2", "v3"] })],
      ),
      messageId: "m1",
      chunksById: new Map<string, DocChildById>(),
      citedSources: [],
    });
    expect(frame.technical.routing).toEqual({
      sources: ["src_a", "src_b"],
      filters: { dim_a: ["v1"], dim_b: ["v2", "v3"] },
    });
    expect(() => v.parse(ChatTraceFrameSchema, frame)).not.toThrow();
  });

  it("keeps an empty source list as the route's own statement, not as absence", () => {
    const frame = deriveTraceFrame({
      trace: traceOf([{ id: "c1" }], [routingEvent([], {})]),
      messageId: "m1",
      chunksById: new Map<string, DocChildById>(),
      citedSources: [],
    });
    expect(frame.technical.routing).toEqual({ sources: [], filters: {} });
  });

  it("omits the block entirely when the trace recorded no routing decision", () => {
    // Absent is not the same claim as empty: a trace with no routing event must
    // not read as "not restricted".
    const frame = deriveTraceFrame({
      trace: traceOf([{ id: "c1" }]),
      messageId: "m1",
      chunksById: new Map<string, DocChildById>(),
      citedSources: [],
    });
    expect(frame.technical).not.toHaveProperty("routing");
    expect(() => v.parse(ChatTraceFrameSchema, frame)).not.toThrow();
  });

  it("names the filters the run GAVE UP, from the retriever's own events", () => {
    // `filters` is the route's DECISION; a relaxed run ran without some of it. A
    // probe that changed nothing (`adopted: false`) is machinery, not a relaxation;
    // an absent `adopted` is a trace from before probing, where every drop applied.
    const relaxedEvent = (adopted: boolean | undefined, dropped: Record<string, string[]>) =>
      ({
        stage: "retriever" as const,
        kind: "filter_relaxed" as const,
        detail: {
          dropped,
          retained: { dim_a: ["v1"] },
          track: "primary",
          hits: adopted === false ? 0 : 3,
          ...(adopted !== undefined ? { adopted } : {}),
        },
        at: 3,
      }) satisfies Trace["events"][number];
    const frame = deriveTraceFrame({
      trace: traceOf(
        [{ id: "c1" }],
        [
          routingEvent(["src_a"], { dim_a: ["v1"], dim_c: ["v4"], dim_d: ["v5"] }),
          relaxedEvent(false, { dim_c: ["v4"] }),
          relaxedEvent(true, { dim_c: ["v4"] }),
          relaxedEvent(undefined, { dim_d: ["v5"] }),
        ],
      ),
      messageId: "m1",
      chunksById: new Map<string, DocChildById>(),
      citedSources: [],
    });
    expect(frame.technical.routing?.relaxed).toEqual([
      { key: "dim_c", values: ["v4"] },
      { key: "dim_d", values: ["v5"] },
    ]);
    expect(() => v.parse(ChatTraceFrameSchema, frame)).not.toThrow();
  });

  it("carries no `relaxed` list when the run gave nothing up", () => {
    // Absent, not empty: a run that relaxed nothing must not read as a record of
    // an empty drop list.
    const frame = deriveTraceFrame({
      trace: traceOf([{ id: "c1" }], [routingEvent(["src_a"], { dim_a: ["v1"] })]),
      messageId: "m1",
      chunksById: new Map<string, DocChildById>(),
      citedSources: [],
    });
    expect(frame.technical.routing).toEqual({ sources: ["src_a"], filters: { dim_a: ["v1"] } });
  });
});

/**
 * The reviewer pre-gate's verdict is the persisted `decision` event projected,
 * never a client-side reading: a cleared screen that passed every citation, an unclear one
 * that names its reason and leaves a citation unjudged, and — when the run never
 * entered the pre-gate — no block at all, because absence is not "cleared".
 */
describe("the reviewer pre-gate verdict in the technical layer", () => {
  const decisionEvent = (
    stage: "reviewer" | "router",
    detail: {
      purpose?: string;
      outcome: "cleared" | "unclear";
      reason?: (typeof DECISION_SCREEN_REASONS)[number];
      threshold?: number;
      items: { index: number; key: string; score?: number }[];
      unattested?: string[];
    },
    at = 7,
  ) =>
    ({
      stage,
      kind: "decision" as const,
      detail: { purpose: "citation_support", ...detail },
      at,
    }) satisfies Trace["events"][number];

  it("projects a cleared screen: outcome, threshold, and the per-citation scores", () => {
    const frame = deriveTraceFrame({
      trace: traceOf(
        [{ id: "c1" }],
        [
          decisionEvent("reviewer", {
            outcome: "cleared",
            threshold: 0.5,
            items: [
              { index: 0, key: "QS. 2:255", score: 0.93 },
              { index: 1, key: "HR. Malik no. 18", score: 0.61 },
            ],
          }),
        ],
      ),
      messageId: "m1",
      chunksById: new Map<string, DocChildById>(),
      citedSources: [],
    });
    expect(frame.technical.reviewer).toEqual({
      outcome: "cleared",
      threshold: 0.5,
      items: [
        { index: 0, key: "QS. 2:255", score: 0.93 },
        { index: 1, key: "HR. Malik no. 18", score: 0.61 },
      ],
    });
    expect(() => v.parse(ChatTraceFrameSchema, frame)).not.toThrow();
  });

  it("projects an unclear screen with its reason and an unjudged citation left unscored", () => {
    const frame = deriveTraceFrame({
      trace: traceOf(
        [{ id: "c1" }],
        [
          decisionEvent("reviewer", {
            outcome: "unclear",
            reason: "malformed_answer",
            threshold: 0.5,
            items: [{ index: 0, key: "QS. 2:255" }],
          }),
        ],
      ),
      messageId: "m1",
      chunksById: new Map<string, DocChildById>(),
      citedSources: [],
    });
    expect(frame.technical.reviewer).toEqual({
      outcome: "unclear",
      reason: "malformed_answer",
      threshold: 0.5,
      items: [{ index: 0, key: "QS. 2:255" }],
    });
    // "Not judged" is the absence of a score, never a zero.
    expect(frame.technical.reviewer?.items[0]?.score).toBeUndefined();
    expect(() => v.parse(ChatTraceFrameSchema, frame)).not.toThrow();
  });

  it("projects the citations no passage could attest", () => {
    // The no_passage event lists every item unscored (no call was made) and names
    // the ones with nothing to judge: the frame keeps that distinction rather than
    // flattening both rows into "not judged".
    const frame = deriveTraceFrame({
      trace: traceOf(
        [{ id: "c1" }],
        [
          decisionEvent("reviewer", {
            outcome: "unclear",
            reason: "no_passage",
            threshold: 0.5,
            items: [
              { index: 0, key: "QS. 2:255" },
              { index: 1, key: "QS. 2:255-256" },
            ],
            unattested: ["QS. 2:255-256"],
          }),
        ],
      ),
      messageId: "m1",
      chunksById: new Map<string, DocChildById>(),
      citedSources: [],
    });
    expect(frame.technical.reviewer).toEqual({
      outcome: "unclear",
      reason: "no_passage",
      threshold: 0.5,
      items: [
        { index: 0, key: "QS. 2:255" },
        { index: 1, key: "QS. 2:255-256" },
      ],
      unattested: ["QS. 2:255-256"],
    });
    expect(() => v.parse(ChatTraceFrameSchema, frame)).not.toThrow();
  });

  it("omits the block when the trace recorded no reviewer decision", () => {
    const frame = deriveTraceFrame({
      trace: traceOf([{ id: "c1" }]),
      messageId: "m1",
      chunksById: new Map<string, DocChildById>(),
      citedSources: [],
    });
    expect(frame.technical).not.toHaveProperty("reviewer");
    expect(() => v.parse(ChatTraceFrameSchema, frame)).not.toThrow();
  });

  it("reads the last reviewer-stage decision, and only the reviewer stage's", () => {
    // Append order is the trace's precedence: a re-entered stage appends its new
    // verdict rather than replacing the old one, so the last record is the run's.
    // A decision another stage recorded is not the pre-gate's — and it is the LAST
    // event here, so a stage-blind `findLast` would return its 0.9 threshold and
    // fail the assertion below. That event deliberately shares the pre-gate's
    // purpose, passed explicitly at its call site rather than inherited from the
    // helper, so the stage clause — not the purpose clause — is what excludes it.
    const frame = deriveTraceFrame({
      trace: traceOf(
        [{ id: "c1" }],
        [
          decisionEvent(
            "reviewer",
            { outcome: "unclear", reason: "below_threshold", threshold: 0.5, items: [] },
            7,
          ),
          decisionEvent("router", { outcome: "unclear", threshold: 0.9, items: [] }, 8),
          decisionEvent("reviewer", { outcome: "cleared", threshold: 0.5, items: [] }, 9),
          decisionEvent(
            "router",
            { purpose: "citation_support", outcome: "cleared", threshold: 0.9, items: [] },
            10,
          ),
        ],
      ),
      messageId: "m1",
      chunksById: new Map<string, DocChildById>(),
      citedSources: [],
    });
    expect(frame.technical.reviewer).toEqual({ outcome: "cleared", threshold: 0.5, items: [] });
  });

  it("ignores another screen's decision recorded inside the reviewer stage", () => {
    // The stage is not the screen: a second Decider inside the reviewer stage
    // records its own purpose, and the pre-gate's verdict must not be shadowed by
    // it even though it is the newest decision on the trace.
    const frame = deriveTraceFrame({
      trace: traceOf(
        [{ id: "c1" }],
        [
          decisionEvent(
            "reviewer",
            { outcome: "unclear", reason: "below_threshold", threshold: 0.5, items: [] },
            7,
          ),
          decisionEvent(
            "reviewer",
            { purpose: "answer_completeness", outcome: "cleared", threshold: 0.9, items: [] },
            8,
          ),
        ],
      ),
      messageId: "m1",
      chunksById: new Map<string, DocChildById>(),
      citedSources: [],
    });
    expect(frame.technical.reviewer).toEqual({
      outcome: "unclear",
      reason: "below_threshold",
      threshold: 0.5,
      items: [],
    });
  });

  it("projects the verdict without a threshold when the decision event carried none", () => {
    // The verdict is the contract's point: a record without the number it was
    // judged against is shown without that number, never dropped and never given a
    // fabricated threshold.
    const frame = deriveTraceFrame({
      trace: traceOf(
        [{ id: "c1" }],
        [decisionEvent("reviewer", { outcome: "unclear", reason: "no_items", items: [] })],
      ),
      messageId: "m1",
      chunksById: new Map<string, DocChildById>(),
      citedSources: [],
    });
    expect(frame.technical.reviewer).toEqual({
      outcome: "unclear",
      reason: "no_items",
      items: [],
    });
    expect(frame.technical.reviewer).not.toHaveProperty("threshold");
    expect(() => v.parse(ChatTraceFrameSchema, frame)).not.toThrow();
  });
});

describe("deriveTraceFrame — the refusal block", () => {
  const refusalEvent = (
    trigger?: string,
    stage: Trace["events"][number]["stage"] = "generator",
  ): Trace["events"][number] => ({
    stage,
    kind: "refusal",
    ...(trigger === undefined ? {} : { detail: { trigger } }),
    reason: "citation(s) not present in retrieved context: QS. 2:284",
    at: 4,
  });

  it("projects the trigger and the stage a refused answer recorded", () => {
    const frame = derive(traceOf([], [refusalEvent("ungrounded_citation")]), []);
    expect(frame.technical.refusal).toEqual({
      stage: "generator",
      trigger: "ungrounded_citation",
    });
  });

  it("projects the prompt-echo trigger a reviewer recorded", () => {
    const frame = derive(traceOf([], [refusalEvent("prompt_echo", "reviewer")]), []);
    expect(frame.technical.refusal).toEqual({
      stage: "reviewer",
      trigger: "prompt_echo",
    });
  });

  it("omits the block on an answer, so absence never means 'unknown trigger'", () => {
    expect(derive(traceOf([]), []).technical.refusal).toBeUndefined();
  });

  it("still carries the block when the trace recorded no trigger", () => {
    expect(derive(traceOf([], [refusalEvent()]), []).technical.refusal).toEqual({
      stage: "generator",
    });
  });

  it("carries the operator-facing reason NOWHERE on the frame", () => {
    // The reason names unretrieved labels in the system's own wording; the panel
    // localizes the trigger instead, so the raw string must not ride the payload.
    const frame = derive(traceOf([], [refusalEvent("ungrounded_citation")]), []);
    expect(JSON.stringify(frame)).not.toContain("not present in retrieved context");
  });

  it("parses against the contract the client renders it with", () => {
    const frame = derive(traceOf([], [refusalEvent("reviewer_fail")]), []);
    expect(() => v.parse(ChatTraceFrameSchema, frame)).not.toThrow();
  });
});

/**
 * The parent's section summary is orientation for the trace only. The fixture
 * rows come from the memory store's own insert/read projection — the producer of
 * `DocChildById` — with the summary on the parent metadata rather than hand-built
 * onto the joined row.
 */
describe("deriveTraceFrame — the parent's AI-written section summary", () => {
  async function storedChunk(parentMetadata: Record<string, unknown>) {
    const store = createMemoryRagStore();
    const parentId = await runStoreEffect(
      store.insertDocParent({
        sourceKey: "quran/2",
        title: "Al-Baqarah",
        metadata: parentMetadata,
      }),
    );
    const childId = await runStoreEffect(
      store.insertDocChild({
        parentId,
        textRaw: "raw",
        textAr: "النص العربي",
        textId: null,
        citation: { sourceType: "quran" },
        embeddingPrimary: null,
        embeddingFallback: null,
        ordinal: 0,
        metadata: { citation: "QS. 2:255" },
      }),
    );
    const rows = await runStoreEffect(store.getDocChildrenByIds([childId]));
    return { row: rows[0]!, childId, parentId, store };
  }

  it("carries the parent's stored summary on the technical chunk", async () => {
    const { row, childId, parentId } = await storedChunk({
      summary: "Ayat tentang keesaan Allah.",
    });
    const frame = derive(traceOf([{ id: childId, score: 0.5 }]), [row]);
    expect(frame.technical.chunks[0]?.sectionSummary).toBe("Ayat tentang keesaan Allah.");
    expect(frame.technical.chunks[0]?.parentId).toBe(parentId);
    expect(() => v.parse(ChatTraceFrameSchema, frame)).not.toThrow();
  });

  it("carries one parent id across sibling chunks, so the panel shows the summary once per parent", async () => {
    const { store, parentId, childId } = await storedChunk({
      summary: "Ayat tentang keesaan Allah.",
    });
    const siblingId = await runStoreEffect(
      store.insertDocChild({
        parentId,
        textRaw: "raw-2",
        textAr: "النص العربي ٢",
        textId: null,
        citation: { sourceType: "quran" },
        embeddingPrimary: null,
        embeddingFallback: null,
        ordinal: 1,
        metadata: { citation: "QS. 2:256" },
      }),
    );
    const rows = await runStoreEffect(store.getDocChildrenByIds([childId, siblingId]));
    const frame = derive(
      traceOf([
        { id: childId, score: 0.5 },
        { id: siblingId, score: 0.4 },
      ]),
      rows,
    );
    expect(frame.technical.chunks.map((chunk) => chunk.parentId)).toEqual([parentId, parentId]);
    expect(v.safeParse(ChatTraceFrameSchema, frame).success).toBe(true);
  });

  it("omits the summary when the parent has none or it is blank", async () => {
    for (const metadata of [{}, { summary: "" }, { summary: "   " }]) {
      const { row, childId } = await storedChunk(metadata);
      const frame = derive(traceOf([{ id: childId }]), [row]);
      expect(frame.technical.chunks[0], JSON.stringify(metadata)).not.toHaveProperty(
        "sectionSummary",
      );
    }
  });

  it("keeps the summary out of the cited-sources and citations frames", async () => {
    const { row, childId } = await storedChunk({ summary: "Ayat tentang keesaan Allah." });
    const chunksById = new Map([[row.id, row]]);
    const { sources } = citedSourcesOf({
      chunkIds: [childId],
      answerText: "Dalilnya [QS. 2:255].",
      chunksById,
    });
    const frame = derive(traceOf([{ id: childId }]), [row], sources);
    expect(frame.sources).toHaveLength(1);
    expect(frame.sources[0]).not.toHaveProperty("sectionSummary");
    expect(frame.sources[0]).not.toHaveProperty("parentId");
    expect(JSON.stringify(frame.sources)).not.toContain("Ayat tentang keesaan Allah.");
    const citations = deriveCitationsFrame({
      trace: traceOf([{ id: childId }]),
      messageId: "m1",
      answerText: "Dalilnya [QS. 2:255].",
      chunksById,
    });
    expect(citations.citations).toHaveLength(1);
    expect(citations.citations[0]).not.toHaveProperty("sectionSummary");
    expect(JSON.stringify(citations)).not.toContain("Ayat tentang keesaan Allah.");
  });
});

/**
 * The deterministic gate's named-surah resolutions are projected into the
 * technical layer from the persisted `citation_resolution` event; the panel
 * renders the written label beside the numeric labels the gate compared it as.
 */
describe("deriveTraceFrame — the citation-resolution record", () => {
  const resolutionEvent = (
    resolutions: { written: string; labels: string[] }[],
    at = 7,
  ): Trace["events"][number] => ({
    stage: "reviewer",
    kind: "citation_resolution",
    detail: { resolutions },
    at,
  });

  it("projects the persisted resolutions into the technical layer, in the event's order", () => {
    const resolutions = [
      { written: "QS. al-Baqarah:284", labels: ["QS. 2:284"] },
      { written: "QS. Al-Baqarah:255-256", labels: ["QS. 2:255", "QS. 2:256"] },
    ];
    const frame = derive(traceOf([{ id: "c1" }], [resolutionEvent(resolutions)]), [
      chunkRow("c1", "Al-Baqarah"),
    ]);
    expect(frame.technical.citationResolutions).toEqual(resolutions);
    expect(() => v.parse(ChatTraceFrameSchema, frame)).not.toThrow();
  });

  it("keeps the latest record when the reviewer stage re-entered", () => {
    const frame = derive(
      traceOf(
        [{ id: "c1" }],
        [
          resolutionEvent([{ written: "QS. al-Baqarah:284", labels: ["QS. 2:284"] }], 7),
          resolutionEvent([{ written: "QS. al-Baqarah:286", labels: ["QS. 2:286"] }], 8),
        ],
      ),
      [chunkRow("c1", "Al-Baqarah")],
    );
    expect(frame.technical.citationResolutions).toEqual([
      { written: "QS. al-Baqarah:286", labels: ["QS. 2:286"] },
    ]);
  });

  it("omits the block when the trace recorded no resolution (citations compared as written)", () => {
    const frame = derive(traceOf([{ id: "c1" }]), [chunkRow("c1", "Al-Baqarah")]);
    expect(frame.technical.citationResolutions).toBeUndefined();
    expect(frame.technical).not.toHaveProperty("citationResolutions");
  });

  it("carries the block only in the technical layer, never on a cited source", () => {
    const cited: ChatTraceChunk[] = [
      { id: "c1", label: "QS. al-Baqarah:286", source: "Al-Baqarah" },
    ];
    const frame = derive(
      traceOf(
        [{ id: "c1" }],
        [resolutionEvent([{ written: "QS. al-Baqarah:286", labels: ["QS. 2:286"] }])],
      ),
      [chunkRow("c1", "Al-Baqarah")],
      cited,
    );
    expect(frame.sources).toEqual(cited);
    expect(frame.technical.citationResolutions).toEqual([
      { written: "QS. al-Baqarah:286", labels: ["QS. 2:286"] },
    ]);
  });
});
