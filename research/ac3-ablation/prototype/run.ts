#!/usr/bin/env bun
/**
 * AC3 retrieval ablation — the instrument, not product code.
 *
 * Runs the real router stage and the real retriever stage (including the
 * decision-model rerank and the deterministic retrieval arms) through the
 * engine's `runPipeline`, with the producer configuration the serving
 * composition root resolves: catalog defaults (the staging model-role
 * assignment table is empty), the cheap router, the Google embedder and the
 * decision decider. The tail stages are stubs and make no provider call; the
 * metric is retrieval recall, read from the runner's `retrieval` event.
 *
 * Arms:
 *   A — single-query baseline: one sub-query carrying the verbatim question,
 *       no router-derived filters (the pre-router retrieval path).
 *   B — router: the real router's repaired sub-queries and source-routing
 *       filters, exactly as the deployed pipeline feeds retrieval.
 *   C — router sub-queries with no filters (optional; needs B's routes).
 *
 * Scoring calls the eval package's own `sourceTypeRecall` and
 * `citationAddressRecall` with the same citation grammar and the same chunk
 * metadata join as `eval:run`. This harness re-runs retrieval against the
 * staging corpus; it is not the eval gate's persisted-trace run.
 *
 * Commands (from the worktree root, with the tunnel open and DATABASE_URL set):
 *   bun research/ac3-ablation/prototype/run.ts --mode=preflight
 *   bun research/ac3-ablation/prototype/run.ts --arms=A,B
 *   bun research/ac3-ablation/prototype/run.ts --arms=C --routes-from=research/ac3-ablation/data/results.json
 *   bun research/ac3-ablation/prototype/run.ts --mode=summary
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { runPipeline } from "../../../packages/rag-core/src/index.ts";
import { createLogger, resolvePostgresStore } from "../../../packages/infra/src/index.ts";
import { createProvidersFromEnv } from "../../../apps/api/src/lib/chat-providers.ts";
import {
  parseCallerPriorityK,
  parseChainEvidenceChainCap,
  parseChainEvidenceChildCap,
  parseLabelLookupCap,
  parseNeighbourCap,
  parseNeighbourRadius,
  parseScopeExpansionCap,
} from "../../../apps/api/src/lib/chat-config.ts";
import { createKajianQRouter } from "../../../packages/kajianq-domain/src/chat-router.ts";
import { createChatRetriever } from "../../../packages/kajianq-domain/src/chat-retrieval-stages.ts";
import { runStoreEffect } from "../../../packages/kajianq-domain/src/chat-pipeline.ts";
import {
  citationAddressRecall,
  loadGoldenSetJson,
  sourceTypeRecall,
} from "../../../packages/eval/src/index.ts";
import { CITATION_GRAMMAR } from "../../../packages/eval/scripts/citation-grammar.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const DATA = resolve(ROOT, "research/ac3-ablation/data");
const FIXTURE = resolve(ROOT, "packages/kajianq-domain/fixtures/golden-set-v0.json");
const LEDGER = resolve(DATA, "paid-ledger.jsonl");
const RESULTS = resolve(DATA, "results.json");
const PREFLIGHT = resolve(DATA, "preflight.json");
const SUMMARY = resolve(DATA, "summary.json");
const CAP_MICRO_USD = Number(process.env.AC3_BUDGET_MICRO_USD ?? "500000");
const MIN_REMAINING_MICRO_USD = 20_000;

const argv = new Map(
  process.argv.slice(2).map((argument) => {
    const clean = argument.replace(/^--/, "");
    const at = clean.indexOf("=");
    return at === -1 ? [clean, "true"] : [clean.slice(0, at), clean.slice(at + 1)];
  }),
);
const mode = argv.get("mode") ?? "run";
const armList = (argv.get("arms") ?? "A,B").split(",").filter(Boolean);

const effectEntry = Bun.resolveSync("effect", resolve(ROOT, "packages/rag-core/src"));
const { Effect } = await import(pathToFileURL(effectEntry).href);

function fail(message: string): never {
  console.error(`ac3-ablation: ${message}`);
  process.exit(1);
}

function ensureDataDir() {
  mkdirSync(DATA, { recursive: true });
}

function readLedger() {
  if (!existsSync(LEDGER)) return [];
  return readFileSync(LEDGER, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function ledgerTotal() {
  return readLedger().reduce((sum, line) => sum + (line.costMicroUsd ?? 0), 0);
}

function appendLedger(lines) {
  ensureDataDir();
  for (const line of lines) appendFileSync(LEDGER, `${JSON.stringify(line)}\n`);
}

function mean(values) {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function createRuntime() {
  if (!process.env.DATABASE_URL)
    fail("DATABASE_URL is required (read-only staging URL on port 15433)");
  if (!/default_transaction_read_only/.test(process.env.DATABASE_URL)) {
    fail("DATABASE_URL must carry options=-c default_transaction_read_only=on");
  }
  // The local checkout names the paid Gemini key GEMINI_PAID_API_KEY; serving
  // binds that value as GOOGLE_EMBEDDING_API_KEY (docs/VPS-CUTOVER-RECORD.md).
  // The harness maps it in-process so no key ever reaches argv.
  if (!process.env.GOOGLE_EMBEDDING_API_KEY && process.env.GEMINI_PAID_API_KEY) {
    process.env.GOOGLE_EMBEDDING_API_KEY = process.env.GEMINI_PAID_API_KEY;
  }
  const store = resolvePostgresStore(process.env.DATABASE_URL, {
    logger: createLogger({ service: "research", route: "ac3-ablation" }),
    slowQueryMs: 60_000,
  });
  const providers = createProvidersFromEnv(process.env);
  const missingRelevant = providers.missingKeys.filter((key) =>
    ["OLLAMA_API_KEY", "GOOGLE_EMBEDDING_API_KEY"].includes(key),
  );
  if (missingRelevant.length > 0) fail(`provider keys missing: ${missingRelevant.join(", ")}`);
  if (providers.decider === null) fail("decision decider is not keyed");
  const retrieval = {
    limit: undefined,
    scopeExpansionCap: parseScopeExpansionCap(process.env.SCOPE_EXPANSION_CAP),
    neighbourRadius: parseNeighbourRadius(process.env.NEIGHBOUR_EXPANSION_RADIUS),
    neighbourCap: parseNeighbourCap(process.env.NEIGHBOUR_EXPANSION_CAP),
    labelLookupCap: parseLabelLookupCap(process.env.LABEL_LOOKUP_CAP),
    callerPriorityK: parseCallerPriorityK(process.env.CALLER_PRIORITY_K),
    chainEvidenceChildCap: parseChainEvidenceChildCap(process.env.CHAIN_EVIDENCE_CHILD_CAP),
    chainEvidenceChainCap: parseChainEvidenceChainCap(process.env.CHAIN_EVIDENCE_CHAIN_CAP),
  };
  const retriever = createChatRetriever({
    store,
    embedder: providers.embedder,
    bridge: runStoreEffect,
    rerankDecider: providers.decider,
    ...retrieval,
  });
  const router = createKajianQRouter(providers.router);
  const baselineRouter = {
    route: (query) =>
      Effect.succeed({
        intent: "baseline",
        subQueries: [{ text: query.text }],
        filters: {},
        attributes: { baseline: true },
      }),
  };
  const assembler = {
    assemble: (routed, chunks) => Effect.succeed({ query: routed, chunks, turns: [] }),
  };
  const generator = { generate: () => Effect.succeed({ text: "" }) };
  const reviewer = { review: (draft) => Effect.succeed(draft) };
  return {
    store,
    providers,
    retriever,
    router,
    baselineRouter,
    tail: { assembler, generator, reviewer },
    retrieval,
    runtimeInfo: {
      routerModel: providers.router.modelId,
      embedderModel: providers.embedder.modelId,
      deciderModel: providers.decider.modelId,
      benchAdoption: providers.benchAdoption,
      roleAssignment: "catalog defaults (model_role_assignments read as empty)",
      retrievalKnobs: retrieval,
      keyAlias: process.env.GOOGLE_EMBEDDING_API_KEY === process.env.GEMINI_PAID_API_KEY,
    },
  };
}

function staticRouter(subQueries) {
  return {
    route: () =>
      Effect.succeed({
        intent: "router-subqueries-only",
        subQueries,
        filters: {},
        attributes: { filtersDropped: true },
      }),
  };
}

function collectCosts(events, meta) {
  const lines = [];
  for (const event of events) {
    const cost = event.cost;
    if (!cost) continue;
    lines.push({
      ...meta,
      stage: event.stage,
      kind: event.kind,
      purpose: event.detail?.purpose ?? null,
      modelId: cost.modelId,
      tokensIn: cost.tokensIn,
      tokensOut: cost.tokensOut,
      latencyMs: cost.latencyMs,
      costMicroUsd: cost.costMicroUsd,
      estimated: cost.estimated ?? null,
      at: event.at,
      recordedAt: new Date().toISOString(),
    });
  }
  return lines;
}

async function loadMetadata(store, ids, cache) {
  const missing = [...new Set(ids)].filter((id) => !cache.has(id));
  if (missing.length === 0) return;
  const rows = await runStoreEffect(store.getDocChildrenByIds(missing));
  for (const row of rows) {
    const meta = row.metadata ?? {};
    cache.set(row.id, {
      sourceType: typeof meta.sourceType === "string" ? meta.sourceType : undefined,
      citation: typeof meta.citation === "string" ? meta.citation : undefined,
    });
  }
  for (const id of missing) if (!cache.has(id)) cache.set(id, {});
}

async function scoreChunks(question, refs, runtime, metaCache) {
  await loadMetadata(
    runtime.store,
    refs.map((ref) => ref.id),
    metaCache,
  );
  const sourceTypeOf = (id) => metaCache.get(id)?.sourceType;
  const citationOf = (id) => metaCache.get(id)?.citation;
  const alternatives = question.citationAlternatives ?? [];
  const grammarOptions = {
    grammar: CITATION_GRAMMAR,
    ...(alternatives.length > 0 ? { alternatives } : {}),
  };
  const addressOf = (label, chunks) =>
    citationAddressRecall([label], chunks, citationOf, grammarOptions);
  const chunks = refs.map((ref) => {
    const meta = metaCache.get(ref.id) ?? {};
    const satisfiesRequired = question.requiredCitations
      .filter((label) => addressOf(label, [ref]) === 1)
      .map((label) => label);
    return {
      id: ref.id,
      citation: meta.citation ?? null,
      sourceType: meta.sourceType ?? null,
      origin: ref.origin ?? null,
      rankDense: ref.rankDense ?? null,
      score: ref.score ?? null,
      rerankScore: ref.rerankScore ?? null,
      satisfiesRequired,
    };
  });
  return {
    sourceTypeRecall: sourceTypeRecall(question.expectedSourceTypes, refs, sourceTypeOf),
    citationAddressRecall: citationAddressRecall(
      question.requiredCitations,
      refs,
      citationOf,
      grammarOptions,
    ),
    required: question.requiredCitations.map((label) => ({
      label,
      present: addressOf(label, refs) === 1,
    })),
    chunks,
  };
}

async function runArm(question, arm, runtime, experiment, metaCache, staticSubQueries) {
  const router =
    arm === "A"
      ? runtime.baselineRouter
      : arm === "B"
        ? runtime.router
        : staticRouter(staticSubQueries);
  const stages = { router, retriever: runtime.retriever, ...runtime.tail };
  let failedEvents = [];
  let answer;
  let error = null;
  try {
    answer = await Effect.runPromise(
      runPipeline(
        stages,
        { text: question.question },
        {},
        {
          traceId: `${experiment}-${question.id}-${arm}`,
          onFailedTrace: (trace) => {
            failedEvents = trace.events;
          },
        },
      ),
    );
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
  const events = answer?.trace?.events ?? failedEvents;
  const costs = collectCosts(events, { experiment, questionId: question.id, arm });
  appendLedger(costs);
  const retrieval = [...events].reverse().find((event) => event.kind === "retrieval");
  const refs = retrieval?.detail?.chunks ?? [];
  let metrics = null;
  if (retrieval) {
    try {
      metrics = await scoreChunks(question, refs, runtime, metaCache);
    } catch (cause) {
      error = error ?? (cause instanceof Error ? cause.message : String(cause));
    }
  }
  const intent = [...events].reverse().find((event) => event.kind === "intent");
  const sourceRouting = [...events].reverse().find((event) => event.kind === "source_routing");
  const subqueries = events
    .filter((event) => event.kind === "subquery")
    .map((event) => event.detail);
  const rerank = [...events].reverse().find((event) => event.kind === "rerank");
  const filterRelaxations = events
    .filter((event) => event.kind === "filter_relaxed")
    .map((event) => event.detail);
  const expansions = {
    scope: events.filter((event) => event.kind === "scope_expansion").map((event) => event.detail),
    neighbourhood: events
      .filter((event) => event.kind === "neighbour_expansion")
      .map((event) => event.detail),
    citationLookup: events
      .filter((event) => event.kind === "citation_lookup")
      .map((event) => event.detail),
    callerPriority: events
      .filter((event) => event.kind === "caller_priority")
      .map((event) => event.detail),
  };
  const eventCounts = {};
  for (const event of events) {
    const key = `${event.stage}:${event.kind}`;
    eventCounts[key] = (eventCounts[key] ?? 0) + 1;
  }
  return {
    arm,
    experiment,
    ok: error === null,
    error,
    costMicroUsd: costs.reduce((sum, line) => sum + line.costMicroUsd, 0),
    costCalls: costs.length,
    route: {
      intent: intent?.detail?.intent ?? null,
      attributes: intent?.detail?.attributes ?? null,
      subqueries,
      sources: sourceRouting?.detail?.sources ?? [],
      filters: sourceRouting?.detail?.filters ?? {},
    },
    retrieval: retrieval
      ? {
          chunkCount: refs.length,
          originCounts: refs.reduce((counts, ref) => {
            const origin = ref.origin ?? "fused";
            counts[origin] = (counts[origin] ?? 0) + 1;
            return counts;
          }, {}),
        }
      : null,
    metrics,
    rerank: rerank
      ? {
          purpose: rerank.detail?.purpose ?? null,
          outcome: rerank.detail?.outcome ?? null,
          reason: rerank.detail?.reason ?? null,
          candidateCount: rerank.detail?.items?.length ?? null,
          items: rerank.detail?.items ?? null,
        }
      : null,
    filterRelaxations,
    expansions,
    eventCounts,
  };
}

function questionRecord(question) {
  return {
    id: question.id,
    question: question.question,
    language: question.language,
    expectedBehavior: question.expectedBehavior,
    expectedSourceTypes: question.expectedSourceTypes,
    requiredCitations: question.requiredCitations,
    citationAlternatives: question.citationAlternatives ?? [],
    tags: question.tags ?? [],
    arms: {},
  };
}

function loadFixture() {
  return loadGoldenSetJson(readFileSync(FIXTURE, "utf8"), FIXTURE);
}

function writeResults(results) {
  ensureDataDir();
  writeFileSync(RESULTS, `${JSON.stringify(results, null, 2)}\n`);
}

function writeSummary(results) {
  const arms = ["A", "B", "C"];
  const means = {};
  for (const arm of arms) {
    const rows = results.questions.map((q) => q.arms[arm]).filter(Boolean);
    const source = rows.map((r) => r.metrics?.sourceTypeRecall).filter((v) => v !== undefined);
    const address = rows
      .map((r) => r.metrics?.citationAddressRecall)
      .filter((v) => v !== undefined);
    means[arm] = {
      measured: rows.length,
      meanSourceTypeRecall: mean(source),
      meanCitationAddressRecall: mean(address),
      costMicroUsd: rows.reduce((sum, r) => sum + (r.costMicroUsd ?? 0), 0),
    };
  }
  const deltas = results.questions
    .filter((q) => q.arms.A?.metrics && q.arms.B?.metrics)
    .map((q) => ({
      id: q.id,
      sourceTypeA: q.arms.A.metrics.sourceTypeRecall,
      sourceTypeB: q.arms.B.metrics.sourceTypeRecall,
      sourceTypeDelta: q.arms.B.metrics.sourceTypeRecall - q.arms.A.metrics.sourceTypeRecall,
      addressA: q.arms.A.metrics.citationAddressRecall,
      addressB: q.arms.B.metrics.citationAddressRecall,
      addressDelta: q.arms.B.metrics.citationAddressRecall - q.arms.A.metrics.citationAddressRecall,
      requiredA: q.arms.A.metrics.required,
      requiredB: q.arms.B.metrics.required,
      routerIntent: q.arms.B.route.intent,
      routerSources: q.arms.B.route.sources,
      routerFilters: q.arms.B.route.filters,
      routerSubqueries: q.arms.B.route.subqueries,
      baselineSubqueries: q.arms.A.route.subqueries,
    }));
  const summary = {
    generatedAt: new Date().toISOString(),
    head: results.meta?.head ?? null,
    capMicroUsd: CAP_MICRO_USD,
    ledgerTotalMicroUsd: ledgerTotal(),
    means,
    deltas,
  };
  ensureDataDir();
  writeFileSync(SUMMARY, `${JSON.stringify(summary, null, 2)}\n`);
  return summary;
}

function printSummary(summary) {
  console.log("arm means:");
  for (const [arm, value] of Object.entries(summary.means)) {
    console.log(
      `  ${arm}: n=${value.measured} sourceType=${value.meanSourceTypeRecall} address=${value.meanCitationAddressRecall} costMicroUsd=${value.costMicroUsd}`,
    );
  }
  console.log("questions with any B-A difference:");
  for (const row of summary.deltas) {
    if (
      row.sourceTypeDelta !== 0 ||
      row.addressDelta !== 0 ||
      row.requiredA?.some((r) => !r.present) ||
      row.requiredB?.some((r) => !r.present)
    ) {
      console.log(
        `  ${row.id}: source ${row.sourceTypeA}->${row.sourceTypeB}, address ${row.addressA}->${row.addressB}, requiredA=${JSON.stringify(row.requiredA)}, requiredB=${JSON.stringify(row.requiredB)}`,
      );
    }
  }
  console.log(
    `ledger total (all runs): ${summary.ledgerTotalMicroUsd} micro-USD of ${CAP_MICRO_USD}`,
  );
}

function syntheticChecks() {
  const chunk = [{ id: "c1" }];
  const cases = [
    ["sourceType hit", sourceTypeRecall(["quran"], chunk, () => "quran"), 1],
    ["sourceType miss", sourceTypeRecall(["quran"], chunk, () => "hadith"), 0],
    [
      "address hit",
      citationAddressRecall(["QS. 2:255"], chunk, () => "QS. 2:255", {
        grammar: CITATION_GRAMMAR,
      }),
      1,
    ],
    [
      "address miss",
      citationAddressRecall(["QS. 2:255"], chunk, () => "QS. 2:254", {
        grammar: CITATION_GRAMMAR,
      }),
      0,
    ],
  ];
  for (const [name, actual, expected] of cases) {
    if (actual !== expected)
      fail(`synthetic check failed: ${name} (got ${actual}, expected ${expected})`);
  }
  console.log(`synthetic checks: ${cases.length}/${cases.length} pass`);
}

async function preflight() {
  syntheticChecks();
  const fixture = loadFixture();
  const question = fixture.questions.find((q) => q.id === "gs-v0-021");
  if (!question) fail("gs-v0-021 is not in the fixture");
  const runtime = createRuntime();
  const metaCache = new Map();
  console.log("runtime:", JSON.stringify(runtime.runtimeInfo, null, 2));
  const results = [];
  for (const arm of ["A", "B"]) {
    const row = await runArm(question, arm, runtime, "E0", metaCache, undefined);
    results.push(row);
    const refs = row.metrics?.chunks ?? [];
    const sourceTypeOf = (id) => metaCache.get(id)?.sourceType;
    const citationOf = (id) => metaCache.get(id)?.citation;
    const negativeAddress =
      refs.length > 0
        ? citationAddressRecall(["HR. Bukhari no. 99999"], refs, citationOf, {
            grammar: CITATION_GRAMMAR,
          })
        : null;
    const negativeSource =
      refs.length > 0 ? sourceTypeRecall(["not-a-source-type"], refs, sourceTypeOf) : null;
    if (row.error) fail(`preflight ${arm} failed: ${row.error}`);
    if (row.metrics?.sourceTypeRecall !== 1) {
      fail(`preflight ${arm}: expected source-type recall 1, got ${row.metrics?.sourceTypeRecall}`);
    }
    if (row.metrics?.citationAddressRecall !== 1) {
      fail(
        `preflight ${arm}: expected required citation HR. Bukhari no. 191 retrieved, got ${row.metrics?.citationAddressRecall}`,
      );
    }
    if (negativeAddress !== 0)
      fail(`preflight ${arm}: fabricated citation was matched (${negativeAddress})`);
    if (negativeSource !== 0)
      fail(`preflight ${arm}: impossible source type was matched (${negativeSource})`);
    row.knownBad = { negativeAddress, negativeSource };
  }
  ensureDataDir();
  writeFileSync(
    PREFLIGHT,
    `${JSON.stringify(
      {
        at: new Date().toISOString(),
        fixture: FIXTURE,
        questionId: question.id,
        runtime: runtime.runtimeInfo,
        results,
        ledgerTotalMicroUsd: ledgerTotal(),
      },
      null,
      2,
    )}\n`,
  );
  console.log(
    `preflight: gs-v0-021 A/B both retrieved HR. Bukhari no. 191 and source type hadith; fabricated citation and impossible source type both scored 0; ledger total ${ledgerTotal()} micro-USD`,
  );
}

async function ablation() {
  const fixture = loadFixture();
  const runtime = createRuntime();
  const metaCache = new Map();
  const results = {
    meta: {
      head: process.env.AC3_HEAD ?? null,
      fixture: FIXTURE,
      startedAt: new Date().toISOString(),
      runtime: runtime.runtimeInfo,
      capMicroUsd: CAP_MICRO_USD,
      scoring:
        "eval package citationAddressRecall + sourceTypeRecall (exact address, alternatives, grammar)",
    },
    questions: fixture.questions.map(questionRecord),
  };
  const byId = new Map(results.questions.map((q) => [q.id, q]));
  const includesC = armList.includes("C");
  if (includesC) {
    const routesFrom = resolve(
      ROOT,
      argv.get("routes-from") ?? "research/ac3-ablation/data/results.json",
    );
    if (!existsSync(routesFrom)) fail(`routes file not found: ${routesFrom}`);
    const existing = JSON.parse(readFileSync(routesFrom, "utf8"));
    if (existing.meta) {
      results.meta = {
        ...existing.meta,
        ...results.meta,
        startedAt: existing.meta.startedAt,
        cStartedAt: results.meta.startedAt,
      };
    }
    for (const q of existing.questions ?? []) {
      const target = byId.get(q.id);
      if (target) target.arms = { ...q.arms };
    }
  }
  const startSpent = ledgerTotal();
  let spent = startSpent;
  const cExperiment = armList.length === 1 && armList[0] === "C" ? "E2" : "E1";
  for (const question of fixture.questions) {
    const record = byId.get(question.id);
    for (const arm of armList) {
      if (arm === "C") {
        const b = record.arms.B;
        if (!b?.route?.subqueries?.length) {
          record.arms.C = {
            arm: "C",
            experiment: cExperiment,
            ok: false,
            error: "no B route available for arm C",
            costMicroUsd: 0,
          };
          continue;
        }
        if (CAP_MICRO_USD - spent < MIN_REMAINING_MICRO_USD) {
          record.arms.C = {
            arm: "C",
            experiment: cExperiment,
            ok: false,
            error: "budget stop",
            costMicroUsd: 0,
          };
          continue;
        }
        const row = await runArm(
          question,
          "C",
          runtime,
          cExperiment,
          metaCache,
          b.route.subqueries,
        );
        record.arms.C = row;
        spent = ledgerTotal();
        continue;
      }
      if (CAP_MICRO_USD - spent < MIN_REMAINING_MICRO_USD) {
        record.arms[arm] = {
          arm,
          experiment: "E1",
          ok: false,
          error: "budget stop",
          costMicroUsd: 0,
        };
        continue;
      }
      const row = await runArm(question, arm, runtime, "E1", metaCache, undefined);
      record.arms[arm] = row;
      spent = ledgerTotal();
      if (row.error) console.error(`  ${question.id} arm ${arm} failed: ${row.error}`);
    }
    writeResults(results);
    const a = record.arms.A?.metrics;
    const b = record.arms.B?.metrics;
    console.log(
      `${question.id}: A=${a ? `${a.sourceTypeRecall}/${a.citationAddressRecall}` : "n/a"} B=${b ? `${b.sourceTypeRecall}/${b.citationAddressRecall}` : "n/a"} spent=${spent}`,
    );
    if (spent >= CAP_MICRO_USD) {
      console.log(`budget reached at ${spent} micro-USD; stopping`);
      break;
    }
  }
  results.meta.finishedAt = new Date().toISOString();
  results.meta.ledgerTotalMicroUsd = ledgerTotal();
  writeResults(results);
  const summary = writeSummary(results);
  printSummary(summary);
}

function summaryOnly() {
  if (!existsSync(RESULTS)) fail(`no results file at ${RESULTS}`);
  const results = JSON.parse(readFileSync(RESULTS, "utf8"));
  const summary = writeSummary(results);
  printSummary(summary);
}

/**
 * E2, optional: the exact #429/#431 probe wording, which is not the current
 * fixture row (the fixture was reworded after the ticket). It exists to tie the
 * #431 attribution to the wording the refusal was actually observed on.
 */
async function legacy431() {
  const fixture = loadFixture();
  const base = fixture.questions.find((q) => q.id === "gs-v0-014");
  if (!base) fail("gs-v0-014 is not in the fixture");
  const legacyQuestion = {
    ...base,
    id: "gs-v0-014-legacy-429",
    question: "Jelaskan perbedaan niat dan ikhlas berdasarkan QS. 98:5!",
  };
  const runtime = createRuntime();
  const metaCache = new Map();
  const arms = {};
  for (const arm of ["A", "B"]) {
    arms[arm] = await runArm(legacyQuestion, arm, runtime, "E3", metaCache, undefined);
    const row = arms[arm];
    console.log(
      `${legacyQuestion.id} arm ${arm}: sourceType=${row.metrics?.sourceTypeRecall} address=${row.metrics?.citationAddressRecall} required=${JSON.stringify(row.metrics?.required)} chunks=${row.retrieval?.chunkCount} filterRelaxations=${JSON.stringify(row.filterRelaxations)}`,
    );
  }
  ensureDataDir();
  writeFileSync(
    resolve(DATA, "legacy-431.json"),
    `${JSON.stringify(
      {
        at: new Date().toISOString(),
        note: "the #429/#431 probe wording; not the current fixture row",
        runtime: runtime.runtimeInfo,
        question: legacyQuestion,
        arms,
        ledgerTotalMicroUsd: ledgerTotal(),
      },
      null,
      2,
    )}\n`,
  );
}

if (mode === "preflight") {
  await preflight();
} else if (mode === "summary") {
  summaryOnly();
} else if (mode === "run") {
  await ablation();
} else if (mode === "legacy") {
  await legacy431();
} else {
  fail(`unknown mode "${mode}"`);
}
