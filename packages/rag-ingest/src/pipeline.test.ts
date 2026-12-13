import { describe, expect, it, vi } from "vite-plus/test";
import type { RagStore } from "@app/infra";
import { StoreError, type Provider } from "@app/rag-core";
import { EmbedMisalignment, runIngestion } from "./pipeline";
import type { ParsedParent } from "./types";
import { Cause, Effect } from "effect";

/** In-memory RagStore fake: idempotent by sourceKey / (parentId, ordinal). */
function fakeStore() {
  const parents = new Map<string, { id: string; title: string | null; metadata: unknown }>();
  const children = new Map<string, Record<string, unknown>>();
  const pairs = new Map<string, Record<string, unknown>>();
  let seq = 0;
  const store: RagStore = {
    insertDocParent(input) {
      return Effect.sync(() => {
        seq += 1;
        const existing = parents.get(input.sourceKey);
        const id = existing?.id ?? `p${seq}`;
        parents.set(input.sourceKey, {
          id,
          title: input.title,
          metadata: input.metadata,
        });
        return id;
      });
    },
    insertDocChild(input) {
      return Effect.map(this.insertDocChildren([input]), (ids) => ids[0] ?? `c${seq}`);
    },
    insertDocChildren(batch) {
      return Effect.forEach(batch, (input) =>
        Effect.sync(() => {
          seq += 1;
          const key = `${input.parentId}:${input.ordinal}`;
          const id = (children.get(key)?.id as string | undefined) ?? `c${seq}`;
          children.set(key, {
            id,
            textRaw: input.textRaw,
            textAr: input.textAr,
            textId: input.textId ?? null,
            ordinal: input.ordinal,
          });
          return id;
        }),
      );
    },
    upsertAlignedPair(input) {
      return Effect.sync(() => {
        const existing = pairs.get(input.pairKey);
        const id = typeof existing?.id === "string" ? existing.id : `pair${pairs.size + 1}`;
        pairs.set(input.pairKey, { id, ...input });
        return id;
      });
    },
    similaritySearch() {
      return Effect.succeed([]);
    },
    getDocChildrenByIds() {
      return Effect.succeed([]);
    },
    countDocChildrenByMetadata() {
      return Effect.succeed([]);
    },
    listDocChildrenByParentSourceKey() {
      return Effect.succeed([]);
    },
    findDocChildrenByMetadata() {
      return Effect.succeed([]);
    },
    listDocChildNeighboursByChildIds() {
      return Effect.succeed([]);
    },
    insertAnswerTrace() {
      return Effect.succeed("");
    },
    getAnswerTraceByMessage() {
      return Effect.succeed(null);
    },
    getAnswerTraceById() {
      return Effect.succeed(null);
    },
    getChatSessionUser() {
      return Effect.succeed(null);
    },
    createChatSession() {
      return Effect.succeed("");
    },
    insertChatMessage() {
      return Effect.succeed("");
    },
    getChatMessages() {
      return Effect.succeed([]);
    },
    createSession() {
      return Effect.succeed({ userId: "", sessionId: "", token: "", expiresAt: 0 });
    },
    resolveUserId() {
      return Effect.succeed(null);
    },
    deleteUserCascade() {
      return Effect.void;
    },
    cleanupExpiredSessions() {
      return Effect.succeed(0);
    },
    insertEvalRun(input) {
      return Effect.succeed(input.id ?? `eval${(seq += 1)}`);
    },
    refreshEvalRun() {
      return Effect.succeed(void 0);
    },
    insertEvalResult() {
      return Effect.succeed(`er${(seq += 1)}`);
    },
    getEvalRun() {
      return Effect.succeed(null);
    },
    listEvalRuns() {
      return Effect.succeed([]);
    },
    getEvalResultsByRun() {
      return Effect.succeed([]);
    },
    insertFeedback() {
      return Effect.succeed(`fb${(seq += 1)}`);
    },
    getAnswerFeedbackTarget() {
      return Effect.succeed(null);
    },
    listAdminFeedback() {
      return Effect.succeed({ rows: [], total: 0 });
    },
    getAdminFeedback() {
      return Effect.succeed(null);
    },
    adminFeedbackSummary() {
      return Effect.succeed({
        total: 0,
        byStatus: {},
        byCategory: {},
        oldestAt: null,
        reportedInWindow: 0,
      });
    },
    reviewFeedback() {
      return Effect.succeed(null);
    },
    // The admin reads are not part of ingestion's surface: this fake only has to
    // satisfy the seam.
    recordAdminAccess() {
      return Effect.succeed(undefined);
    },
    listAdminTraces() {
      return Effect.succeed({ rows: [], total: 0 });
    },
    getAdminTrace() {
      return Effect.succeed(null);
    },
    getAdminTraceRaw() {
      return Effect.succeed(null);
    },
    purgeAdminAccessLog() {
      return Effect.succeed(0);
    },
    revokeAdminSession() {
      return Effect.succeed(undefined);
    },
    isAdminSessionRevoked() {
      return Effect.succeed(false);
    },
    purgeAdminSessionRevocations() {
      return Effect.succeed(0);
    },
    syncModelConfigs() {
      return Effect.succeed(undefined);
    },
    listModelConfigs() {
      return Effect.succeed([]);
    },
    listModelRoleAssignments() {
      return Effect.succeed([]);
    },
    replaceModelRoleAssignments() {
      return Effect.succeed(undefined);
    },
    // The graph reads are not part of ingestion's surface either: this fake only
    // has to satisfy the seam, and the memory store covers what they answer.
    findNarratorsByName() {
      return Effect.succeed([]);
    },
    getNarratorsByIds() {
      return Effect.succeed({ narrators: [], missingIds: [] });
    },
    listChainsForChild() {
      return Effect.succeed([]);
    },
    listChainsByCollection() {
      return Effect.succeed({ rows: [], nextAfterId: null });
    },
    // The graph writes are not ingestion's surface either; the pilot's gated suite
    // exercises them against the real store.
    upsertNarrator() {
      return Effect.fail(new StoreError({ kind: "config", cause: new Error("not a graph store") }));
    },
    insertNarratorChains() {
      return Effect.fail(new StoreError({ kind: "config", cause: new Error("not a graph store") }));
    },
    deleteCorpusRows() {
      return Effect.succeed({ childrenDeleted: 0, chainsDeleted: 0 });
    },
  };
  return {
    store,
    parents: () => [...parents.values()],
    children: () => [...children.values()],
    pairs: () => [...pairs.values()],
  };
}

/** Deterministic embedder: vector is the text hash repeated to a fixed dim. */
function fakeProvider(dim = 8, seen?: string[][]): Provider {
  return {
    modelId: "fake-embedder",
    embed: (spec) =>
      Effect.sync(() => {
        seen?.push([...spec.texts]);
        const vectors = spec.texts.map((text) => {
          const seed = [...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7);
          return Array.from({ length: dim }, (_, i) => ((seed + i) % 17) / 17);
        });
        return {
          vectors,
          cost: {
            modelId: "fake-embedder",
            tokensIn: spec.texts.length,
            tokensOut: 0,
            latencyMs: 1,
            costMicroUsd: spec.texts.length,
          },
        };
      }),
    generate: () => Effect.die("not used"),
    stream: () => Effect.die("not used"),
  };
}

function twoParents(): ParsedParent[] {
  return [
    {
      sourceKey: "src/1",
      title: "One",
      metadata: { k: 1 },
      children: [
        {
          sourceKey: "src/1:0",
          textRaw: "raw one",
          textPrimary: "primary one",
          textSecondary: "secondary one",
          citation: { c: 1 },
          metadata: {},
        },
        {
          sourceKey: "src/1:1",
          textRaw: "raw two",
          textPrimary: "primary two",
          textSecondary: "secondary two",
          citation: { c: 2 },
          metadata: {},
        },
      ],
    },
    {
      sourceKey: "src/2",
      title: "Two",
      metadata: {},
      children: [
        {
          sourceKey: "src/2:0",
          textRaw: "raw three",
          textPrimary: "primary three",
          textSecondary: null,
          citation: { c: 3 },
          metadata: {},
        },
      ],
    },
  ];
}

describe("runIngestion", () => {
  it("writes parents and children, embedding both tracks and recording costs", async () => {
    const f = fakeStore();
    const provider = fakeProvider();
    const result = await runIngestion(
      async () => twoParents(),
      { archiveKey: "archive/key", raw: new Uint8Array() },
      { store: f.store, embedder: provider, summarizer: null },
    );

    expect(result.parentIds).toHaveLength(2);
    expect(f.children()).toHaveLength(3);
    // Primary track embedded for all 3 children; the secondary track only for
    // the 2 rows that carry it (the null-secondary row is skipped, never sent
    // as an empty part), so cost = 3 + 2 = 5 micro-USD.
    expect(result.report.llmCalls).toHaveLength(2);
    expect(result.report.childrenWritten).toBe(3);
    expect(result.report.parentsWritten).toBe(2);
    expect(result.report.costMicroUsd).toBe(5);
    expect(result.report.details?.embeddedSecondaryTrack).toBe(true);
  });

  it("never sends an empty text to the embedder (the empty-Part 400)", async () => {
    // The corpus legitimately contains rows with no secondary-language text;
    // sending `null` as `""` makes the vendor reject the request
    // (`400 … contains an empty Part`), so the row is skipped and keeps a null
    // fallback vector.
    const f = fakeStore();
    const seen: string[][] = [];
    const written: Record<string, unknown>[] = [];
    const store: RagStore = {
      ...f.store,
      insertDocChildren(batch) {
        for (const row of batch) written.push(row as unknown as Record<string, unknown>);
        return f.store.insertDocChildren(batch);
      },
    };
    const result = await runIngestion(
      async () => twoParents(),
      { archiveKey: "archive/key", raw: new Uint8Array() },
      { store, embedder: fakeProvider(8, seen), summarizer: null },
    );

    expect(seen.flat().every((text) => text.trim() !== "")).toBe(true);
    // Two batches: 3 primary texts + 2 secondary texts (not 3).
    expect(seen.map((batch) => batch.length).sort()).toEqual([2, 3]);
    const nullSecondary = written.find((c) => c.textId === null);
    expect(nullSecondary?.embeddingFallback).toBeNull();
    expect(nullSecondary?.embeddingPrimary).not.toBeNull();
    expect(result.report.costMicroUsd).toBe(5);
  });

  it("embedConcurrency > 1 runs batches in parallel while keeping rows aligned", async () => {
    const f = fakeStore();
    let inFlight = 0;
    let maxInFlight = 0;
    const slowEmbedder: Provider = {
      modelId: "fake-embedder",
      embed: (spec) =>
        Effect.gen(function* () {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          yield* Effect.sleep("10 millis");
          inFlight -= 1;
          return {
            vectors: spec.texts.map((text) => [text.length, 1]),
            cost: {
              modelId: "fake-embedder",
              tokensIn: spec.texts.length,
              tokensOut: 0,
              latencyMs: 10,
              costMicroUsd: spec.texts.length,
            },
          };
        }),
      generate: () => Effect.die("not used"),
      stream: () => Effect.die("not used"),
    };
    // 8 children of distinct lengths → 2 batches per track at batchSize 4.
    const parents: ParsedParent[] = [
      {
        sourceKey: "src/a",
        title: null,
        metadata: {},
        children: Array.from({ length: 8 }, (_, i) => ({
          sourceKey: `src/a/${i}`,
          textRaw: `raw ${i}`,
          textPrimary: `primary text ${i} `.repeat(i + 1),
          textSecondary: `sekunder ${i}`,
          citation: {},
          metadata: {},
        })),
      },
    ];
    const written: Record<string, unknown>[] = [];
    const store: RagStore = {
      ...f.store,
      insertDocChildren(batch) {
        written.push(...batch.map((row) => ({ ...row })));
        return f.store.insertDocChildren(batch);
      },
    };
    const result = await runIngestion(
      async () => parents,
      { archiveKey: "archive/key", raw: new Uint8Array() },
      { store, embedder: slowEmbedder, summarizer: null, embedBatchSize: 4, embedConcurrency: 2 },
    );
    expect(maxInFlight).toBe(2); // bounded, and actually parallel
    expect(result.report.childrenWritten).toBe(8);
    // Row alignment survived concurrent batches: vector[0] is the text length.
    for (const row of written) {
      expect(row.embeddingPrimary).toEqual([(row.textAr as string).length, 1]);
      expect(row.embeddingFallback).toEqual([(row.textId as string).length, 1]);
    }
  });

  it("defaults to serial embedding when embedConcurrency is unset", async () => {
    const f = fakeStore();
    let inFlight = 0;
    let maxInFlight = 0;
    const slowEmbedder: Provider = {
      modelId: "fake-embedder",
      embed: (spec) =>
        Effect.gen(function* () {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          yield* Effect.sleep("5 millis");
          inFlight -= 1;
          return {
            vectors: spec.texts.map(() => [1]),
            cost: {
              modelId: "fake-embedder",
              tokensIn: spec.texts.length,
              tokensOut: 0,
              latencyMs: 5,
              costMicroUsd: spec.texts.length,
            },
          };
        }),
      generate: () => Effect.die("not used"),
      stream: () => Effect.die("not used"),
    };
    const parents: ParsedParent[] = [
      {
        sourceKey: "src/a",
        title: null,
        metadata: {},
        children: Array.from({ length: 4 }, (_, i) => ({
          sourceKey: `src/a/${i}`,
          textRaw: `raw ${i}`,
          textPrimary: `primary ${i}`,
          textSecondary: null,
          citation: {},
          metadata: {},
        })),
      },
    ];
    await runIngestion(
      async () => parents,
      { archiveKey: "archive/key", raw: new Uint8Array() },
      { store: f.store, embedder: slowEmbedder, summarizer: null, embedBatchSize: 2 },
    );
    expect(maxInFlight).toBe(1);
  });

  it("a misaligned batch under concurrency fails the run, records its cost, and interrupts in-flight siblings", async () => {
    const f = fakeStore();
    const aborted: string[] = [];
    const flakyEmbedder: Provider = {
      modelId: "fake-embedder",
      embed: (spec) =>
        spec.texts[0] === "primary 2"
          ? // Misaligned response: a real billed call with the wrong shape.
            Effect.succeed({
              vectors: spec.texts.map(() => [1]).slice(0, spec.texts.length - 1),
              cost: {
                modelId: "fake-embedder",
                tokensIn: spec.texts.length,
                tokensOut: 0,
                latencyMs: 5,
                costMicroUsd: spec.texts.length,
              },
            })
          : Effect.sleep("20 millis").pipe(
              Effect.flatMap(() =>
                Effect.succeed({
                  vectors: spec.texts.map(() => [1]),
                  cost: {
                    modelId: "fake-embedder",
                    tokensIn: spec.texts.length,
                    tokensOut: 0,
                    latencyMs: 20,
                    costMicroUsd: spec.texts.length,
                  },
                }),
              ),
              // Track fail-fast sibling interruption: an in-flight batch's
              // exit is interruption-only (no typed failure of its own), which
              // Effect v4 reports through `Cause.hasInterruptsOnly`.
              Effect.onExit((exit) =>
                Effect.sync(() => {
                  if (exit._tag === "Failure" && Cause.hasInterruptsOnly(exit.cause))
                    if (spec.texts[0] !== undefined) aborted.push(spec.texts[0]);
                }),
              ),
            ),
      generate: () => Effect.die("not used"),
      stream: () => Effect.die("not used"),
    };
    const parents: ParsedParent[] = [
      {
        sourceKey: "src/a",
        title: null,
        metadata: {},
        children: Array.from({ length: 6 }, (_, i) => ({
          sourceKey: `src/a/${i}`,
          textRaw: `raw ${i}`,
          textPrimary: `primary ${i}`,
          textSecondary: null,
          citation: {},
          metadata: {},
        })),
      },
    ];
    // The run rejects with the typed EmbedMisalignment itself — Effect v4's
    // `runPromise` rejects a typed failure with the error instance, not a
    // FiberFailure wrapper.
    let rejection: unknown;
    try {
      await runIngestion(
        async () => parents,
        { archiveKey: "archive/key", raw: new Uint8Array() },
        {
          store: f.store,
          embedder: flakyEmbedder,
          summarizer: null,
          embedBatchSize: 2,
          embedConcurrency: 3,
        },
      );
    } catch (err) {
      rejection = err;
    }
    expect(rejection).toBeDefined();
    expect(rejection).toBeInstanceOf(EmbedMisalignment);
    const misaligned = rejection as EmbedMisalignment;
    expect(misaligned.expected).toBe(2);
    expect(misaligned.received).toBe(1);
    // Fail-fast interrupted in-flight siblings (their scope finalizers ran).
    expect(aborted.length).toBeGreaterThan(0);
    // No children written for a failed run.
    expect(f.children()).toHaveLength(0);
  });

  it("rejects non-positive or non-integer embedConcurrency at the boundary (C2)", async () => {
    const f = fakeStore();
    await expect(
      runIngestion(
        async () => twoParents(),
        { archiveKey: "archive/key", raw: new Uint8Array() },
        { store: f.store, embedder: fakeProvider(), summarizer: null, embedConcurrency: 0 },
      ),
    ).rejects.toThrow(RangeError);
    await expect(
      runIngestion(
        async () => twoParents(),
        { archiveKey: "archive/key", raw: new Uint8Array() },
        { store: f.store, embedder: fakeProvider(), summarizer: null, embedConcurrency: 1.5 },
      ),
    ).rejects.toThrow(/must be a positive integer/);
  });

  it("is idempotent: re-running produces no duplicate parents or children", async () => {
    const f = fakeStore();
    const run = () =>
      runIngestion(
        async () => twoParents(),
        { archiveKey: "archive/key", raw: new Uint8Array() },
        { store: f.store, embedder: fakeProvider(), summarizer: null },
      );
    await run();
    await run();
    expect(f.parents()).toHaveLength(2);
    expect(f.children()).toHaveLength(3);
  });

  it("stores the LLM parent summary on the parent's metadata", async () => {
    const f = fakeStore();
    const summarizer = vi.fn(async (input: { sourceKey: string }) => ({
      summary: `summary ${input.sourceKey}`,
      cost: {
        modelId: "test-summarizer",
        tokensIn: 1,
        tokensOut: 1,
        latencyMs: 1,
        costMicroUsd: 2,
      },
    }));
    await runIngestion(
      async () => twoParents(),
      { archiveKey: "archive/key", raw: new Uint8Array() },
      { store: f.store, embedder: fakeProvider(), summarizer },
    );
    expect(summarizer).toHaveBeenCalledTimes(2);
    const p1 = f.parents().find((p) => p.title === "One");
    expect((p1?.metadata as Record<string, unknown>)?.summary).toBe("summary src/1");
  });

  it("records the summarizer's LLM calls into the report's cost (review A6)", async () => {
    const f = fakeStore();
    const result = await runIngestion(
      async () => twoParents(),
      { archiveKey: "archive/key", raw: new Uint8Array() },
      {
        store: f.store,
        embedder: fakeProvider(),
        summarizer: async (input: { sourceKey: string }) => ({
          summary: `summary ${input.sourceKey}`,
          cost: {
            modelId: "test-summarizer",
            tokensIn: 1,
            tokensOut: 1,
            latencyMs: 1,
            costMicroUsd: 7,
          },
        }),
      },
    );
    const summarizerCalls = result.report.llmCalls.filter((c) => c.modelId === "test-summarizer");
    expect(summarizerCalls).toHaveLength(2); // one per parent
    expect(result.report.costMicroUsd).toBe(5 + 2 * 7);
  });

  it("rejects a parser that emits duplicate parent keys (fail loudly, never dupe)", async () => {
    const f = fakeStore();
    const dup = twoParents();
    dup.push({ ...dup[0]! });
    await expect(
      runIngestion(
        async () => dup,
        { archiveKey: "k", raw: new Uint8Array() },
        { store: f.store, embedder: fakeProvider(), summarizer: null },
      ),
    ).rejects.toThrow(/duplicate parent sourceKey/);
  });

  it("rejects a parser that repeats a child key (the pair upsert would overwrite)", async () => {
    const f = fakeStore();
    const bad = twoParents();
    bad[0]!.children = [
      bad[0]!.children[0]!,
      { ...bad[0]!.children[1]!, sourceKey: bad[0]!.children[0]!.sourceKey },
    ];
    await expect(
      runIngestion(
        async () => bad,
        { archiveKey: "k", raw: new Uint8Array() },
        { store: f.store, embedder: fakeProvider(), summarizer: null },
      ),
    ).rejects.toThrow(/duplicate child sourceKey/);
  });

  it("rejects a fractional or negative child ordinal (no row a re-run can find)", async () => {
    const f = fakeStore();
    const bad = twoParents();
    bad[0]!.children = [{ ...bad[0]!.children[0]!, ordinal: -1 }, ...bad[0]!.children.slice(1)];
    await expect(
      runIngestion(
        async () => bad,
        { archiveKey: "k", raw: new Uint8Array() },
        { store: f.store, embedder: fakeProvider(), summarizer: null },
      ),
    ).rejects.toThrow(/invalid ordinal/);
  });

  it("rejects a child with empty primary text (canonical evidence is mandatory)", async () => {
    const f = fakeStore();
    const bad = twoParents();
    bad[0]!.children = [
      { ...bad[0]!.children[0]!, textPrimary: "  " },
      ...bad[0]!.children.slice(1),
    ];
    await expect(
      runIngestion(
        async () => bad,
        { archiveKey: "k", raw: new Uint8Array() },
        { store: f.store, embedder: fakeProvider(), summarizer: null },
      ),
    ).rejects.toThrow(/empty primary text/);
  });

  it("rejects a summarizer that returns an empty summary", async () => {
    const f = fakeStore();
    await expect(
      runIngestion(
        async () => twoParents(),
        { archiveKey: "k", raw: new Uint8Array() },
        {
          store: f.store,
          embedder: fakeProvider(),
          summarizer: async () => ({
            summary: "",
            cost: { modelId: "t", tokensIn: 0, tokensOut: 0, latencyMs: 0, costMicroUsd: 0 },
          }),
        },
      ),
    ).rejects.toThrow(/empty summary/);
  });
});
