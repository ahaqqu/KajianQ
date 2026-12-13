#!/usr/bin/env bun
/**
 * ingest-kitab.mjs — the `ingest:kitab` Bun CLI.
 *
 *   bun run ingest:kitab -- --work <id> --source <path> --check       # free: read + report
 *   bun run ingest:kitab -- --work <id> --source <path> --estimate    # free: the paid pass's arithmetic
 *   bun run ingest:kitab -- --work <id> --source <path> --snapshot <label> [--no-summaries]   # the paid pass
 *
 * Source: the staged OpenITI transcription of the work (`--source`, a local file;
 * raw bytes belong in R2 per ADR-0073, never in the repo). The archived bytes are
 * the single source of truth — the domain parser re-reads them and derives the
 * volume/page/bab of every chunk from the transcription's own page markers.
 * `--work` names the registry entry the file is read as; the entry's edition and
 * volume set are what the file's own header has to confirm.
 *
 * Idempotency is in persistence, not in cost: a pass re-embeds every row it reads,
 * so a re-run over a landed work re-pays for it (ADR-0037). That is why the paid
 * pass is gated on a verified pre-ingest snapshot (`--snapshot`, ADR-0038) and why
 * the free `--check` and `--estimate` modes exist: read first, spend after.
 *
 * The run writes the Arabic track and nothing else: no translation is requested,
 * loaded or attached (ADR-0073), so every row's `text_id` and `embedding_fallback`
 * stay null and the Indonesian wording is produced when an answer is written.
 *
 * `--no-summaries` drops the section-summary leg from the paid pass: the
 * summarizer role is never resolved and no summary call is made, so a run with
 * only the embedder configured can ingest the embeddings. Parents are then
 * written without a summary in their metadata — absent, not an empty placeholder.
 * The section summary has no reader yet, so the corpus can be embedded now and
 * the summaries deferred until a consumer exists.
 */
import * as app from "@app/infra";
import * as ingest from "@app/rag-ingest";
import * as domain from "@app/kajianq-domain";
import {
  archiveKitabTranscription,
  parseKitabArgs,
  readTranscription,
  requireSnapshot,
  resolveKitabSummarizer,
} from "./kitab-pass.mjs";

const R2_PREFIX = "kitab/openiti";

const logger = app.createLogger({ script: "ingest:kitab" });

function fail(msg) {
  logger.error(msg);
  process.exit(1);
}

let cli;
try {
  cli = parseKitabArgs(process.argv.slice(2));
} catch (error) {
  fail(error.message);
}

const workId = cli.workId;
if (!domain.isKitabWorkId(workId)) {
  fail(
    `unknown kitab work "${workId}"; the registry carries ${Object.keys(domain.KITAB_WORKS).join(", ")}`,
  );
}

// The free modes are one pass over the transcription: read it, report what it
// holds, and stop before any store write.
const rawBytes = readTranscription(cli.source);
const archiveKey = `${R2_PREFIX}/${workId}`;
// The CLI reads the staged whole transcription, so it holds the read to the
// whole-work guarantees: a header that confirms the registry's edition and
// volume set, and a page marker in every declared volume. A partial, unconfirmed
// or volume-less file is refused before any store write or paid call.
const options = { workId, requireEdition: true, requireVolumes: true };

let read;
try {
  read = domain.readKitabTranscription({ archiveKey, raw: rawBytes }, options);
} catch (error) {
  // A malformed file is reported as the specific thing it is missing, never
  // ingested as a document with a plausible-looking page one.
  logger.error("transcription refused", {
    work: workId,
    reason: error.reason ?? null,
    message: error.message,
  });
  process.exit(1);
}
const stats = domain.kitabIngestionStats(read.parsed, read.chunking);
logger.info("read", stats);

if (cli.mode === "check") {
  logger.info("--check passed — store untouched, no LLM/embedding spend");
  process.exit(0);
}

if (cli.mode === "estimate") {
  const config = app.loadProviderConfig(process.env.PROVIDER_PROFILE);
  const priceOf = (role) => {
    const chain = config.roles[role]?.chain ?? [];
    const [vendor, modelId] = app.parseCandidateKey(chain[0] ?? "");
    const prices = config.vendors[vendor]?.models[modelId]?.priceMicroUsdPerMTok ?? {};
    return { modelId, in: Number(prices.in ?? 0), out: Number(prices.out ?? 0) };
  };
  const embed = priceOf("embedder");
  const summarize = cli.noSummaries ? { modelId: null, in: 0, out: 0 } : priceOf("summarizer");

  const citableChars = read.chunking.parents
    .flatMap((parent) => parent.children)
    .reduce((n, child) => n + child.textPrimary.length, 0);
  const parents = read.chunking.parents.length;
  const summarizedParents = cli.noSummaries ? 0 : parents;
  const estimate = domain.estimateKitabPaidRun({
    citableChars,
    parents: summarizedParents,
    charsPerToken: 2.5,
    summaryCharsPerParent: cli.noSummaries ? 0 : 400,
    charsPerParent: parents === 0 ? 0 : Math.ceil(citableChars / parents),
    prices: {
      embedIn: embed.in,
      summaryIn: summarize.in,
      summaryOut: summarize.out,
    },
  });
  logger.info("estimate (free — no provider call)", {
    inputs: {
      citableChars,
      parents,
      summarizeParents: !cli.noSummaries,
      charsPerToken: 2.5,
      summaryCharsPerParent: cli.noSummaries ? 0 : 400,
    },
    models: { embedder: embed.modelId, summarizer: summarize.modelId },
    pricesMicroUsdPerMTok: {
      embedIn: embed.in,
      summaryIn: summarize.in,
      summaryOut: summarize.out,
    },
    tokens: {
      embedInput: estimate.embedInputTokens,
      summaryInput: estimate.summaryInputTokens,
      summaryOutput: estimate.summaryOutputTokens,
    },
    costMicroUsd: {
      embedding: estimate.embeddingMicroUsd,
      summarizer: estimate.summarizerMicroUsd,
      total: estimate.totalMicroUsd,
    },
    totalUsd: estimate.totalUsd,
  });
  process.exit(0);
}

// ---- the paid pass ----
// The snapshot gate comes first: no money-spending ingest starts without a
// verified pre-ingest snapshot (ADR-0038).
try {
  requireSnapshot(cli.snapshot);
} catch (error) {
  fail(error.message);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) fail("DATABASE_URL is not set");

const store = app.resolvePostgresStore(databaseUrl, { logger });
const config = app.loadProviderConfig(process.env.PROVIDER_PROFILE);
const { provider: embedder } = app.resolveRole(config, "embedder", {
  env: process.env,
  retrySchedule: app.batchRetrySchedule,
});
let summarizerProvider;
try {
  summarizerProvider = resolveKitabSummarizer({
    config,
    env: process.env,
    retrySchedule: app.batchRetrySchedule,
    resolveRole: app.resolveRole,
    noSummaries: cli.noSummaries,
  });
} catch (error) {
  fail(error.message);
}

// Archive the raw transcription before persisting derived rows (ADR-0073).
const archive = await archiveKitabTranscription({
  rawBytes,
  prefix: archiveKey,
  fingerprint: domain.archiveFingerprint(rawBytes),
  createS3ObjectStore: app.createS3ObjectStore,
  log: logger,
});

// The parser reads the archived bytes, so the run is reproducible from the archive alone.
const result = await ingest.runIngestion(
  domain.kitabSourceParser(options),
  { archiveKey: archive.prefix ?? archiveKey, raw: rawBytes },
  {
    store,
    embedder,
    summarizer:
      summarizerProvider === null ? null : domain.kitabSectionSummarizer(summarizerProvider),
    embedBatchSize: 64,
    writeBatchSize: 64,
  },
);

const report = {
  ...result.report,
  // What the parser held back is part of the report: a run that does not say what
  // it dropped hides the material a reader would expect to find.
  quarantined: stats.quarantined,
  details: {
    ...result.report.details,
    ...domain.kitabIngestionStats(read.parsed, read.chunking),
    archiveStored: archive.stored,
    archivePrefix: archive.prefix,
  },
};

await ingest.runStoreEffect(
  store.insertEvalRun({
    id: report.runId,
    label: `ingest:kitab ${workId} ${new Date().toISOString()}`,
    report,
  }),
);

logger.info("done", {
  work: workId,
  parentsWritten: report.parentsWritten,
  childrenWritten: report.childrenWritten,
  costMicroUsd: report.costMicroUsd,
  llmCalls: report.llmCalls.length,
  runId: report.runId,
});
