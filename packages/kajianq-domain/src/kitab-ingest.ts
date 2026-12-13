import type { SourceInput, SourceParser } from "@app/rag-ingest";
import { chunkKitabPassages, type KitabChunkOptions, type KitabChunking } from "./kitab-chunk";
import { parseKitabText, type KitabParse, type KitabParseOptions } from "./kitab-parse";
import { getKitabWork, type KitabWorkId } from "./kitab-source";

/**
 * The kitab side of the ingestion seams: decode the archived transcription bytes,
 * read them into one document, and hand the engine the parents and children it
 * expects. The engine's `SourceParser` seam receives domain documents as opaque
 * values, so every kitab, matn, page and bab decision stays in this pack.
 *
 * The archived bytes are the single source of truth: the parser re-reads the
 * transcription it was given and derives everything from it, so a run is
 * reproducible from the archive alone.
 */

export type KitabIngestOptions = KitabChunkOptions &
  KitabParseOptions & {
    workId: KitabWorkId;
  };

/**
 * The `SourceInput.archiveKey` label a work's transcription is read under: the
 * provenance the parser and the CLIs carry, not the `ObjectStore` key the bytes
 * are archived at. The stored object is written by the paid pass as
 * `kitab/openiti/<work>/<content fingerprint>/transcription.md`, so the label
 * and the object key are deliberately different names for different things.
 */
export function kitabArchiveLabel(workId: KitabWorkId): string {
  return `kitab/${workId}/${getKitabWork(workId).upstream.uri}`;
}

/** Decode the archived bytes into the transcription text. */
export function decodeKitabArchive(input: SourceInput): string {
  const text = new TextDecoder().decode(input.raw);
  if (text.trim().length === 0) {
    throw new Error(`kitab ingest: archive "${input.archiveKey}" is empty`);
  }
  return text;
}

/** Wrap transcription text as the archive input the parser and the CLIs read. */
export function kitabSourceInput(text: string, archiveKey: string): SourceInput {
  return { archiveKey, raw: new TextEncoder().encode(text) };
}

/**
 * Read one transcription end to end: the document and its chunking.
 *
 * The edition gate is on by default because this is the path that writes rows:
 * a file whose header never confirmed the registry's edition cannot be stamped
 * with it. Whole-work coverage is opt-in ({@link KitabParseOptions.requireVolumes})
 * so a real excerpt can still be read in tests; the paid CLI requires it.
 */
export function readKitabTranscription(
  input: SourceInput,
  options: KitabIngestOptions,
): { parsed: KitabParse; chunking: KitabChunking } {
  const parsed = parseKitabText(decodeKitabArchive(input), options.workId, {
    requireEdition: options.requireEdition ?? true,
    requireVolumes: options.requireVolumes ?? false,
  });
  return { parsed, chunking: chunkKitabPassages(parsed, options) };
}

/**
 * The domain `SourceParser` for `runIngestion`.
 *
 * `translations` is the paid translation step's output keyed by chunk identity;
 * without it every chunk keeps an empty secondary track, which is the honest
 * state before translation rather than a fabricated one.
 */
export function kitabSourceParser(options: KitabIngestOptions): SourceParser {
  return async (input) => readKitabTranscription(input, options).chunking.parents;
}

/**
 * The facts an ingestion report carries beyond the engine's own counts: how much
 * of the transcription became citable evidence, and what was held back and why.
 * A run whose quarantine is not reported hides the material it dropped, so each
 * reason carries its passage count, its character count and its first source
 * line — enough for an operator to see the size of the loss, not only that one
 * exists.
 */
export function kitabIngestionStats(
  parsed: KitabParse,
  chunking: KitabChunking,
): Record<string, unknown> {
  const work = getKitabWork(parsed.workId);
  const quarantine = Object.values(chunking.quarantined);
  return {
    work: work.id,
    edition: `${work.edition.publisher.replace(/\s*-\s*/u, ", ")} ${work.edition.yearHijri} H / ${work.edition.yearCe}`,
    editionConfirmed: parsed.editionConfirmed,
    transcriptionLicence: work.rights.transcriptionLicence,
    pages: parsed.stats.pages,
    sections: parsed.stats.sections,
    kitabSections: parsed.stats.kitabSections,
    babSections: parsed.stats.babSections,
    paragraphs: parsed.stats.paragraphs,
    volumes: parsed.stats.volumes,
    missingVolumes: parsed.stats.missingVolumes,
    unpagedOpeningPassages: parsed.stats.unpagedOpeningPassages,
    emptyHeadings: parsed.stats.emptyHeadings,
    cleanedEmptyParagraphs: parsed.stats.cleanedEmpty,
    parents: chunking.parents.length,
    childlessSections: chunking.stats.childlessSections,
    chunks: chunking.stats.chunks,
    translatedChunks: chunking.stats.translatedChunks,
    longestChunkChars: chunking.stats.longestChunkChars,
    quarantinedUnpagedOpening: chunking.quarantined.unpagedOpening.passages,
    quarantinedUnpagedOpeningChars: chunking.quarantined.unpagedOpening.chars,
    quarantinedUnpagedOpeningFirstLine: chunking.quarantined.unpagedOpening.firstLine,
    quarantinedSharh: chunking.quarantined.sharh.passages,
    quarantinedSharhChars: chunking.quarantined.sharh.chars,
    quarantinedSharhFirstLine: chunking.quarantined.sharh.firstLine,
    quarantined: quarantine.reduce((n, reason) => n + reason.passages, 0),
    quarantinedChars: quarantine.reduce((n, reason) => n + reason.chars, 0),
  };
}
