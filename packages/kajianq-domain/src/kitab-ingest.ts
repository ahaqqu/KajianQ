import type { SourceInput, SourceParser } from "@app/rag-ingest";
import { chunkKitabPassages, type KitabChunkOptions, type KitabChunking } from "./kitab-chunk";
import { parseKitabText, type KitabParse, type KitabParseOptions } from "./kitab-parse";
import { getKitabWork, type KitabWork, type KitabWorkId } from "./kitab-source";

/**
 * The kitab side of the ingestion seams: decode the archived transcription bytes,
 * read them into one document, and hand the engine the parents and children it
 * expects. The engine's `SourceParser` seam receives domain documents as opaque
 * values, so every kitab, matn, page and bab decision stays in this pack.
 *
 * The archived bytes are the single source of truth: the parser re-reads the
 * transcription it was given and derives everything from it, so a run is
 * reproducible from the archive alone.
 *
 * The parser writes the Arabic track only. No translation is loaded, requested
 * or attached (ADR-0073): a work is stored with a translation only where a human
 * made one, and no title here ships one, so `text_id` and `embedding_fallback`
 * stay null for every row this path writes.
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
 * with it. Whole-work coverage is on by default too; an excerpt opts out with
 * {@link KitabParseOptions.requireVolumes} set to false.
 */
export function readKitabTranscription(
  input: SourceInput,
  options: KitabIngestOptions,
): { parsed: KitabParse; chunking: KitabChunking } {
  const parsed = parseKitabText(decodeKitabArchive(input), options.workId, {
    requireEdition: options.requireEdition ?? true,
    requireVolumes: options.requireVolumes ?? true,
  });
  return { parsed, chunking: chunkKitabPassages(parsed, options) };
}

/** The domain `SourceParser` for `runIngestion`. */
export function kitabSourceParser(options: KitabIngestOptions): SourceParser {
  return async (input) => readKitabTranscription(input, options).chunking.parents;
}

/** The edition as one operator-facing line: what the rows are cited against. */
function editionLine(work: KitabWork): string {
  const publisher = work.edition.publisher.replace(/\s*-\s*/u, ", ");
  const parts = [publisher];
  if (work.edition.place !== null && !publisher.includes(work.edition.place)) {
    parts.push(work.edition.place);
  }
  if (work.edition.yearHijri !== null) parts.push(`${work.edition.yearHijri} H`);
  if (work.edition.yearCe !== null) parts.push(work.edition.yearCe);
  return parts.join(", ");
}

/**
 * The facts an ingestion report carries beyond the engine's own counts: how much
 * of the transcription became citable evidence, and what was held back and why.
 * A run whose quarantine is not reported hides the material it dropped, so each
 * reason carries its passage count, its character count and its first source
 * line — enough for an operator to see the size of the loss, not only that one
 * exists.
 *
 * The volume set is reported beside its provenance, because a count established
 * from page markers is not the same claim as a count the printed edition states.
 */
export function kitabIngestionStats(
  parsed: KitabParse,
  chunking: KitabChunking,
): Record<string, unknown> {
  const work = getKitabWork(parsed.workId);
  const quarantine = Object.values(chunking.quarantined);
  return {
    work: work.id,
    edition: editionLine(work),
    editionConfirmed: parsed.editionConfirmed,
    transcriptionLicence: work.rights.transcriptionLicence,
    attributionNote: work.attributionNote,
    pages: parsed.stats.pages,
    sections: parsed.stats.sections,
    kitabSections: parsed.stats.kitabSections,
    babSections: parsed.stats.babSections,
    paragraphs: parsed.stats.paragraphs,
    volumes: parsed.stats.volumes,
    volumeSetKind: parsed.stats.volumeSet.kind,
    volumeCount: parsed.stats.volumeSet.count,
    volumeProvenance: parsed.stats.volumeSet.provenance,
    volumeHeaderStatement: parsed.stats.volumeSet.headerStatement,
    missingVolumes: parsed.stats.missingVolumes,
    volumeVerified: parsed.stats.volumeVerified,
    unheadedOpeningPassages: parsed.stats.unheadedOpeningPassages,
    unpagedPassages: parsed.stats.unpagedPassages,
    emptyHeadings: parsed.stats.emptyHeadings,
    emptyParagraphs: parsed.stats.emptyParagraphs,
    barePageMarkers: parsed.stats.barePageMarkers,
    cleanedEmptyParagraphs: parsed.stats.cleanedEmpty,
    parents: chunking.parents.length,
    childlessSections: chunking.stats.childlessSections,
    chunks: chunking.stats.chunks,
    longestChunkChars: chunking.stats.longestChunkChars,
    quarantinedUnheadedOpening: chunking.quarantined.unheadedOpening.passages,
    quarantinedUnheadedOpeningChars: chunking.quarantined.unheadedOpening.chars,
    quarantinedUnheadedOpeningFirstLine: chunking.quarantined.unheadedOpening.firstLine,
    quarantinedUnpaged: chunking.quarantined.unpaged.passages,
    quarantinedUnpagedChars: chunking.quarantined.unpaged.chars,
    quarantinedUnpagedFirstLine: chunking.quarantined.unpaged.firstLine,
    quarantinedSharh: chunking.quarantined.sharh.passages,
    quarantinedSharhChars: chunking.quarantined.sharh.chars,
    quarantinedSharhFirstLine: chunking.quarantined.sharh.firstLine,
    quarantined: quarantine.reduce((n, reason) => n + reason.passages, 0),
    quarantinedChars: quarantine.reduce((n, reason) => n + reason.chars, 0),
  };
}
