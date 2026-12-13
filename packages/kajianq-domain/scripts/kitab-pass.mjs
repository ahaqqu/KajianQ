/**
 * kitab-pass.mjs — the CLI-side I/O of the `ingest:kitab` pass, kept in one module
 * so the composition root stays a thin script within the agentic import cap and
 * so the rules that must never be skipped — the snapshot gate and the argument
 * contract — are testable on their own.
 *
 * The raw transcription, the snapshot check, the argument parsing and the
 * archive put all live here; everything Islamic-domain about the run stays in
 * the pack's TypeScript modules.
 */
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
// Effect bridge for the Effect-shaped ObjectStore seam (ADR-0027 decision 7).
import { Effect } from "effect";
import { createArchiveObjectStore } from "./archive-store.mjs";

/** Read the staged transcription as bytes; the archive and the parser share them. */
export function readTranscription(path) {
  if (!path) throw new Error("a transcription path is required (--source)");
  return new Uint8Array(readFileSync(path));
}

/** Run `db:snapshot require <label>`; the default runner shells out to the operator CLI. */
function runSnapshotRequire(label) {
  return spawnSync("bun", ["run", "db:snapshot", "require", label], { stdio: "inherit" });
}

/**
 * The snapshot gate (ADR-0038): a money-spending pass starts only behind a
 * **verified** pre-ingest snapshot. The operator's label is checked by the
 * snapshot CLI itself, so a label that was never created, or one whose verify
 * went red, stops the pass here rather than after the first paid call.
 */
export function requireSnapshot(label, run = runSnapshotRequire) {
  if (!label) {
    throw new Error(
      "a verified pre-ingest snapshot is required: pass --snapshot <label> (docs/CORPUS-INGEST.md §1)",
    );
  }
  const result = run(label);
  if (result.status !== 0) {
    throw new Error(`the pre-ingest snapshot "${label}" is not verified — refusing to spend`);
  }
}

/** The arguments a mode accepts as `<flag> <value>`. */
const VALUE_FLAGS = new Set(["--source", "--work", "--snapshot"]);
const MODE_FLAGS = new Set(["--check", "--estimate"]);
const BOOLEAN_FLAGS = new Set(["--no-summaries"]);

/**
 * Parse the pass's arguments, rejecting every flag the pass does not own.
 *
 * `--translations` is refused by name rather than ignored: the corpus never
 * holds a machine translation of a primary text (ADR-0073), so a file that used
 * to attach one must fail loudly instead of appearing to be applied.
 */
export function parseKitabArgs(argv) {
  const values = new Map();
  const modes = [];
  let noSummaries = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (BOOLEAN_FLAGS.has(arg)) {
      noSummaries = true;
      continue;
    }
    if (arg === "--translations") {
      throw new Error(
        "kitab ingestion writes no translation: a stored translation exists only where a human made one (ADR-0073), so --translations is not a mode this pass accepts",
      );
    }
    if (MODE_FLAGS.has(arg)) {
      modes.push(arg);
      continue;
    }
    if (VALUE_FLAGS.has(arg)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`${arg} needs a value`);
      }
      values.set(arg, value);
      index += 1;
      continue;
    }
    throw new Error(
      `unknown flag "${arg}"; the pass accepts --source, --work, --check, --estimate, --snapshot, --no-summaries`,
    );
  }
  if (modes.length > 1) throw new Error("--check and --estimate are separate modes; pass one");
  const source = values.get("--source") ?? "";
  if (source === "") throw new Error("--source <path> is required (the staged transcription file)");
  return {
    source,
    workId: values.get("--work") ?? "al-umm",
    snapshot: values.get("--snapshot") ?? "",
    noSummaries,
    mode: modes[0] === "--check" ? "check" : modes[0] === "--estimate" ? "estimate" : "paid",
  };
}

/**
 * Resolve the paid pass's summarizer provider, or null when summaries are off.
 * The early return is the contract: with `--no-summaries` the role is never
 * resolved, so a config with no summarizer key still runs and no summarizer
 * provider is constructed.
 */
export function resolveKitabSummarizer({ config, env, retrySchedule, resolveRole, noSummaries }) {
  if (noSummaries) return null;
  const { provider, missingKeys } = resolveRole(config, "summarizer", { env, retrySchedule });
  if (missingKeys.length > 0) {
    throw new Error(`no API key for the summarizer role: ${missingKeys.join(", ")}`);
  }
  return provider;
}

/** Where one transcription's bytes are archived: prefix + content fingerprint. */
export function kitabArchiveObjectKey(prefix, fingerprint) {
  return `${prefix}/${fingerprint}/transcription.md`;
}

/**
 * Archive the raw transcription through the `ObjectStore` seam (ADR-0073). One
 * object per fingerprint, so a re-run over the same bytes re-puts the same key
 * instead of accumulating copies. Absent R2 credentials the pass reports that it
 * stored nothing — never that it stored something.
 */
export async function archiveKitabTranscription({
  rawBytes,
  prefix,
  fingerprint,
  createS3ObjectStore,
  log,
}) {
  const store = createArchiveObjectStore(createS3ObjectStore);
  if (store === null) {
    log.warn("R2 credentials absent — raw archive NOT stored", { archiveStored: false });
    return { stored: false, prefix: null, key: null };
  }
  const key = kitabArchiveObjectKey(prefix, fingerprint);
  await Effect.runPromise(store.put(key, new TextDecoder().decode(rawBytes)));
  log.info("archived raw transcription", { key });
  return { stored: true, prefix: `${prefix}/${fingerprint}`, key };
}
