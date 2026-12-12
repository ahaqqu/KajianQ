#!/usr/bin/env bun
/**
 * eval-run.mjs — the `eval:run` Golden Set CLI.
 *
 *   bun run eval:run
 *
 * Env (validated by `loadEvalRunConfig` before any spend):
 *   EVAL_API_BASE_URL      the staging /v1/chat origin (required)
 *   EVAL_API_TOKEN         an anonymous Bearer token minted by the API (required)
 *   DATABASE_URL      the staging store to read answer traces from
 *                          and persist eval_runs/eval_results into (required)
 *   EVAL_BUDGET_MICRO_USD  hard spend cap in micro-USD; the run aborts when
 *                          the cap is hit (harness LLM calls + the pipeline
 *                          costs recorded in each answer trace). Unset or 0
 *                          = explicit opt-out; an empty value fails fast.
 *   EVAL_RUN_LABEL         optional run label (defaults to the fixture id)
 *   EVAL_GOLDEN_SET_PATH   optional fixture path override (defaults to the
 *                          domain pack's golden-set-v0.json, resolved from
 *                          the repo root)
 *
 * Thin composition root: wires the SSE client + the Postgres store through
 * the @app/eval seams, runs the harness (`runGoldenSet` owns the run
 * lifecycle — no re-implemented loop, no ledger mutation), and prints the
 * summary. Missing API keys are reported NOT RUN (same posture as
 * provider-smoke): the harness aborts because it needs the staging API to be
 * serving.
 *
 * The config load, budget banner and fixture load are the shared CLI glue in
 * `eval-cli.mjs`; the summary printer is its sibling `eval-summary.mjs` — one
 * copy each, no drift. This script keeps only what is genuinely its own: the
 * v0 content-bar assertion, the golden-set banner line, and the ledger-backed
 * cost figure in the summary.
 * Its exit semantics are the shared policy too: non-zero when any question
 * failed, was skipped, or was never measured, and when the run did not carry a
 * required run-level dimension — the delivered refusal, which no question's
 * verdict expresses.
 */
import * as evalpkg from "@app/eval";
import { createStagingHarness } from "./staging-harness.mjs";
import {
  createBudget,
  exitWithPolicy,
  loadConfig,
  loadFixture,
  printSummary,
  refusalDeliveryGate,
} from "./eval-cli.mjs";

const config = loadConfig("eval:run", process.env);
const budget = createBudget("eval:run", config);

// The Golden Set fixture — validated against the contract, then against the
// v0 content bar (the trap-tag label is the domain's vocabulary). The path
// comes from the validated config (EVAL_GOLDEN_SET_PATH), never a hard-coded
// cross-package URL.
const fixture = loadFixture("eval:run", config, { assertV0: true });
console.log(
  `eval:run: golden set "${fixture.id}" — ${fixture.questions.length} questions, status ${fixture.status}`,
);

// The staging seams (store, chunk-metadata scan, transport, traces, ledger,
// refusal markers) come from the shared bootstrap — one copy, no drift.
const harness = await createStagingHarness(config, budget);

const harnessResult = await evalpkg.runGoldenSet(fixture, {
  transport: harness.transport,
  traces: harness.traces,
  ledger: harness.ledger,
  sourceTypeOf: harness.sourceTypeOf,
  citationOf: harness.citationOf,
  refusalMarkers: harness.refusalMarkers,
  citationGrammar: harness.citationGrammar,
  quoteEquivalences: harness.quoteEquivalences,
  citationIdentity: harness.citationIdentity,
  reportedCitationIdentity: harness.reportedCitationIdentity,
  expansionOrigin: harness.expansionOrigin,
  lookupOrigin: harness.lookupOrigin,
  callerPriorityOrigin: harness.callerPriorityOrigin,
  ...(config.runLabel !== undefined ? { label: config.runLabel } : {}),
  budget,
});

const r = harnessResult;
const report = await harness.runStore(harness.store.getEvalRun(r.runId));
printSummary("eval:run", {
  runId: r.runId,
  questionCount: fixture.questions.length,
  result: r,
  costMicroUsd: report?.costMicroUsd ?? budget.total,
  questions: fixture.questions,
});

// The refusal dimension, read from what the pipeline persisted: the `refusal`
// event's trigger is the only record that separates a delivered refusal from
// refusal-shaped prose, so the answer text is never consulted here. A trap
// question accepted on a grounded answer is not this dimension — the delivery is.
const refusalDelivery = refusalDeliveryGate(r);
console.log(refusalDelivery.lines.join("\n"));

// The shared exit policy: any failed, skipped, or unmeasured question reddens
// this run, and so does a run-level dimension the run did not carry — so the
// release gate's green is a script-readable verdict rather than a summary the
// operator must choose to read. `questionCount` is the fixture count the third
// clause compares recorded outcomes against — a budget-aborted run records
// fewer.
exitWithPolicy("eval:run", {
  runId: r.runId,
  questionCount: fixture.questions.length,
  result: r,
  missingCoverage: refusalDelivery.missingCoverage,
});
