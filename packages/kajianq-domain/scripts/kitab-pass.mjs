/**
 * kitab-pass.mjs — the CLI-side I/O of the `ingest:kitab` pass, kept in one module
 * so the composition root stays a thin script within the agentic import cap and
 * so the two rules that must never be skipped — the snapshot gate and the
 * translation-map contract — are testable on their own.
 *
 * The raw transcription, the snapshot check and the archive put all live here;
 * everything Islamic-domain about the run stays in the pack's TypeScript modules.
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

/**
 * The paid translation step's output: a JSON object of chunk key → Indonesian
 * text. Empty and non-string entries are dropped rather than written, so a chunk
 * with no translation keeps an empty secondary track instead of an empty string.
 */
export function loadTranslations(path) {
  const map = new Map();
  if (!path) return map;
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  for (const [key, text] of Object.entries(parsed)) {
    if (typeof text === "string" && text.trim().length > 0) map.set(key, text);
  }
  return map;
}

/** Where one transcription's bytes are archived: prefix + content fingerprint. */
export function kitabArchiveObjectKey(prefix, fingerprint) {
  return `${prefix}/${fingerprint}/transcription.md`;
}

/**
 * Archive the raw transcription through the `ObjectStore` seam (ADR-0006). One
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
