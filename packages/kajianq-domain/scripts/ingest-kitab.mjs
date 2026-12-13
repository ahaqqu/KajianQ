#!/usr/bin/env bun
/**
 * ingest-kitab.mjs — the `ingest:kitab` Bun CLI.
 *
 *   bun run ingest:kitab -- --source <path> --check       # free: read + report, no store, no spend
 *   bun run ingest:kitab -- --source <path> --estimate    # free: the paid pass's arithmetic
 *   bun run ingest:kitab -- --source <path> --snapshot <label>   # the paid pass, snapshot-gated
 *
 * Source: the staged OpenITI transcription of the work (`--source`, a local file;
 * raw bytes belong in R2 per ADR-0006, never in the repo). The archived bytes are
 * the single source of truth — the domain parser re-reads them and derives the
 * volume/page/bab of every chunk from the transcription's own page markers.
 *
 * Idempotency is in persistence, not in cost: a pass re-embeds every row it reads,
 * so a re-run over a landed work re-pays for it (ADR-0037). That is why the paid
 * pass is gated on a verified pre-ingest snapshot (`--snapshot`, ADR-0038) and why
 * the free `--check` and `--estimate` modes exist: read first, spend after.
 *
 * Translation is a separate paid step whose output is a JSON map of chunk key →
 * Indonesian text (`--translations`). Absent it, every chunk keeps an empty
 * secondary track and is not labeled as machine-translated; nothing is fabricated.
 */
import * as app from "@app/infra";
import * as ingest from "@app/rag-ingest";
import * as domain from "@app/kajianq-domain";
import {
  archiveKitabTranscription,
  loadTranslations,
  readTranscription,
  requireSnapshot,
} from "./kitab-pass.mjs";

const WORK_ID = "al-umm";
const R2_PREFIX = "kitab/openiti";
/** The chat row the price estimate uses for translation until a translation role exists. */
const TRANSLATION_ROLE = process.env.KITAB_TRANSLATION_ROLE ?? "summarizer";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? "") : "";
};
const CHECK_ONLY = args.includes("--check");
const ESTIMATE_ONLY = args.includes("--estimate");
const SOURCE = flag("--source");
const SNAPSHOT = flag("--snapshot");
const TRANSLATIONS = flag("--translations");

const logger = app.createLogger({ script: "ingest:kitab" });

function fail(msg) {
  logger.error(msg);
  process.exit(1);
}

if (SOURCE === "") fail("--source <path> is required (the staged transcription file)");
if (CHECK_ONLY && ESTIMATE_ONLY) fail("--check and --estimate are separate modes; pass one");

// The free modes are one pass over the transcription: read it, report what it
// holds, and stop before any store write.
const rawBytes = readTranscription(SOURCE);
const archiveKey = `${R2_PREFIX}/${WORK_ID}`;
// The CLI reads the staged whole transcription, so it holds the read to the
// whole-work guarantees: a header that confirms the registry's edition, and a
// page marker in every declared volume. A partial or unconfirmed file is refused
// before any store write or paid call.
const options = { workId: WORK_ID, requireEdition: true, requireVolumes: true };

let read;
try {
  read = domain.readKitabTranscription({ archiveKey, raw: rawBytes }, options);
} catch (error) {
  // A malformed file is reported as the specific thing it is missing, never
  // ingested as a document with a plausible-looking page one.
  logger.error("transcription refused", { reason: error.reason ?? null, message: error.message });
  process.exit(1);
}
const stats = domain.kitabIngestionStats(read.parsed, read.chunking);
logger.info("read", stats);

if (CHECK_ONLY) {
  logger.info("--check passed — store untouched, no LLM/embedding spend");
  process.exit(0);
}

if (ESTIMATE_ONLY) {
  const config = app.loadProviderConfig(process.env.PROVIDER_PROFILE);
  const priceOf = (role) => {
    const chain = config.roles[role]?.chain ?? [];
    const [vendor, modelId] = app.parseCandidateKey(chain[0] ?? "");
    const prices = config.vendors[vendor]?.models[modelId]?.priceMicroUsdPerMTok ?? {};
    return { modelId, in: Number(prices.in ?? 0), out: Number(prices.out ?? 0) };
  };
  const embed = priceOf("embedder");
  const translate = priceOf(TRANSLATION_ROLE);
  const summarize = priceOf("summarizer");

  const citableChars = read.chunking.parents
    .flatMap((parent) => parent.children)
    .reduce((n, child) => n + child.textPrimary.length, 0);
  const chunks = read.chunking.stats.chunks;
  const parents = read.chunking.parents.length;
  const embeddedTracks = TRANSLATIONS === "" ? 1 : 2;
  const estimate = domain.estimateKitabPaidRun({
    citableChars,
    chunks,
    embeddedTracks,
    parents,
    charsPerToken: 2.5,
    outputToInputTokens: 1.2,
    summaryCharsPerParent: 400,
    charsPerParent: parents === 0 ? 0 : Math.ceil(citableChars / parents),
    prices: {
      embedIn: embed.in,
      translateIn: translate.in,
      translateOut: translate.out,
      summaryIn: summarize.in,
      summaryOut: summarize.out,
    },
  });
  logger.info("estimate (free — no provider call)", {
    inputs: {
      citableChars,
      chunks,
      embeddedTracks,
      parents,
      charsPerToken: 2.5,
      outputToInputTokens: 1.2,
      summaryCharsPerParent: 400,
    },
    models: {
      embedder: embed.modelId,
      translationRole: TRANSLATION_ROLE,
      translation: translate.modelId,
      summarizer: summarize.modelId,
    },
    pricesMicroUsdPerMTok: {
      embedIn: embed.in,
      translateIn: translate.in,
      translateOut: translate.out,
      summaryIn: summarize.in,
      summaryOut: summarize.out,
    },
    tokens: {
      embedInput: estimate.embedInputTokens,
      translateInput: estimate.translateInputTokens,
      translateOutput: estimate.translateOutputTokens,
      summaryInput: estimate.summaryInputTokens,
      summaryOutput: estimate.summaryOutputTokens,
    },
    costMicroUsd: {
      embedding: estimate.embeddingMicroUsd,
      translation: estimate.translationMicroUsd,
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
  requireSnapshot(SNAPSHOT);
} catch (error) {
  fail(error.message);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) fail("DATABASE_URL is not set");

const translations = loadTranslations(TRANSLATIONS);
if (translations.size > 0) logger.info("translations loaded", { entries: translations.size });

const store = app.resolvePostgresStore(databaseUrl, { logger });
const config = app.loadProviderConfig(process.env.PROVIDER_PROFILE);
const { provider: embedder } = app.resolveRole(config, "embedder", {
  env: process.env,
  retrySchedule: app.batchRetrySchedule,
});
const { provider: summarizerProvider, missingKeys } = app.resolveRole(config, "summarizer", {
  env: process.env,
  retrySchedule: app.batchRetrySchedule,
});
if (missingKeys.length > 0) {
  fail(`no API key for the summarizer role: ${missingKeys.join(", ")}`);
}

// Archive the raw transcription before persisting derived rows (ADR-0006).
const archive = await archiveKitabTranscription({
  rawBytes,
  prefix: archiveKey,
  fingerprint: domain.archiveFingerprint(rawBytes),
  createS3ObjectStore: app.createS3ObjectStore,
  log: logger,
});

// The parser reads the archived bytes, so the run is reproducible from the archive alone.
const result = await ingest.runIngestion(
  domain.kitabSourceParser({ ...options, translations }),
  { archiveKey: archive.prefix ?? archiveKey, raw: rawBytes },
  {
    store,
    embedder,
    summarizer: domain.kitabSectionSummarizer(summarizerProvider),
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
    label: `ingest:kitab ${WORK_ID} ${new Date().toISOString()}`,
    report,
  }),
);

logger.info("done", {
  parentsWritten: report.parentsWritten,
  childrenWritten: report.childrenWritten,
  costMicroUsd: report.costMicroUsd,
  llmCalls: report.llmCalls.length,
  runId: report.runId,
});
