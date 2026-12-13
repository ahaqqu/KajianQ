/**
 * The kitab area of the pack's public surface: the work registry and its printed
 * editions, the transcription lexer, the page-bound document model, the
 * page-and-bab-bounded chunker, the matn/sharh layer rule, the engine parser and
 * the paid pass's cost arithmetic.
 *
 * A re-export surface only: every member below is owned by the module it names.
 */
export {
  KITAB_SOURCE_TYPE,
  KITAB_WORKS,
  formatKitabCitation,
  getKitabWork,
  isKitabWorkId,
  kitabChunkKey,
  kitabEditionMetadata,
  kitabParentSourceKey,
  kitabVolumeCount,
  kitabVolumeRefusal,
  type KitabEdition,
  type KitabRights,
  type KitabUpstream,
  type KitabVolumeProvenance,
  type KitabVolumes,
  type KitabWork,
  type KitabWorkId,
} from "./kitab-source";
export { AL_UMM } from "./kitab-works-shamela";
export { KitabParseError, type KitabParseErrorReason } from "./kitab-error";
export {
  cleanHeadingLabel,
  cleanKitabText,
  lexKitabText,
  type KitabFileMeta,
  type KitabLex,
  type KitabLexStats,
  type KitabMark,
} from "./kitab-markdown";
export {
  parseKitabText,
  type KitabParse,
  type KitabParseOptions,
  type KitabParseStats,
  type KitabPassage,
  type KitabSection,
  type KitabSectionKind,
} from "./kitab-parse";
export {
  KITAB_CHUNK_MAX_CHARS,
  chunkKitabPassages,
  type KitabChunkOptions,
  type KitabChunking,
  type KitabQuarantine,
  type KitabQuarantineStats,
} from "./kitab-chunk";
export {
  SHARH_OPENINGS,
  SHARH_SECTION_PREFIXES,
  classifySectionLayer,
  classifyTextLayer,
  layerCarriedBy,
} from "./kitab-layers";
export {
  decodeKitabArchive,
  kitabArchiveLabel,
  kitabIngestionStats,
  kitabSourceInput,
  kitabSourceParser,
  readKitabTranscription,
  type KitabIngestOptions,
} from "./kitab-ingest";
export {
  KITAB_SUMMARY_SAMPLE_CHUNKS,
  kitabSectionSummarizer,
  kitabSectionSummaryPrompt,
  type KitabSummarizerProvider,
  type KitabSummaryInput,
} from "./kitab-llm";
export {
  estimateKitabPaidRun,
  type KitabPaidRunEstimate,
  type KitabPaidRunInput,
} from "./kitab-ingest-cost";
