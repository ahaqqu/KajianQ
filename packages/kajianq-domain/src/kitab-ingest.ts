import type { SourceInput, SourceParser } from "@app/rag-ingest";
import { chunkKitabPassages, type KitabChunkOptions, type KitabChunking } from "./kitab-chunk";
import { parseKitabText, type KitabParse } from "./kitab-parse";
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

export type KitabIngestOptions = KitabChunkOptions & { workId: KitabWorkId };

/** The archive key a work's raw transcription is stored under (ADR-0006: raw in R2). */
export function kitabArchiveKey(workId: KitabWorkId): string {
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

/** Read one transcription end to end: the document and its chunking. */
export function readKitabTranscription(
  input: SourceInput,
  options: KitabIngestOptions,
): { parsed: KitabParse; chunking: KitabChunking } {
  const parsed = parseKitabText(decodeKitabArchive(input), options.workId);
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
 * A run whose quarantine is not reported hides the material it dropped.
 */
export function kitabIngestionStats(
  parsed: KitabParse,
  chunking: KitabChunking,
): Record<string, unknown> {
  const work = getKitabWork(parsed.workId);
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
    frontMatterPassages: parsed.stats.frontMatterPassages,
    emptyHeadings: parsed.stats.emptyHeadings,
    cleanedEmptyParagraphs: parsed.stats.cleanedEmpty,
    parents: chunking.parents.length,
    childlessSections: chunking.stats.childlessSections,
    chunks: chunking.stats.chunks,
    translatedChunks: chunking.stats.translatedChunks,
    longestChunkChars: chunking.stats.longestChunkChars,
    quarantinedFrontMatter: chunking.quarantined.frontMatter,
    quarantinedSharh: chunking.quarantined.sharh,
    quarantined: chunking.quarantined.frontMatter + chunking.quarantined.sharh,
  };
}
