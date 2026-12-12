/**
 * The hadith area of the pack's public surface: the collection and grade vocabulary,
 * the edition parser, the corpus builder, the per-section summarizer seam, and the
 * narrator identities a transmission chain resolves against.
 *
 * A re-export surface only: every member below is owned by the module it names.
 */
export {
  HADITH_COLLECTIONS,
  HADITH_COLLECTION_NAMES,
  formatHadithCitation,
  hadithMetadata,
  hadithPairId,
  hadithSourceKey,
  isHadithCollection,
  isWeakGrade,
  mapGrades,
  parseHadithCitation,
  type HadithCitation,
  type HadithCollection,
  type HadithRecord,
  type HadithSourceType,
} from "./hadith-source";
/** One loader for the signed maps: the gate's resolver, which the reported block
 * also reads. */
export { curatedIdentityResolvers, type CuratedIdentityResolvers } from "./curated-identities";
export { alignEditions, type AlignmentStats } from "./hadith-align";
export {
  assertHadithIntegrity,
  parseHadithEdition,
  type EditionHadith,
  type HadithEdition,
} from "./hadith-parse";
export {
  buildHadithCorpus,
  bundleHadithSources,
  corpusGradeStats,
  decodeHadithArchive,
  gradeConsolidationStats,
  hadithSourceParser,
  type HadithCorpus,
} from "./hadith-ingest";
export {
  hadithPairKeyFor,
  hadithPairSink,
  hadithSectionSummarizer,
  hadithSectionSummaryPrompt,
  type HadithSummarizerProvider,
} from "./hadith-llm";
export { asIsnad, asNarrator, type Isnad, type Narrator } from "./narrator";
