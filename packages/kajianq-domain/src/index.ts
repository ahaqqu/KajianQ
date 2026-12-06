/**
 * kajianq-domain — the KajianQ domain pack on top of the DARS engine.
 *
 * All Islamic-domain logic lives here (and in `apps/`), never in the engine
 * packages. This pack supplies the domain inputs the engine treats as opaque:
 * retrieval metadata filters, prompt templates (parameterized by language),
 * and the domain vocabulary of CONTEXT.md.
 */

/**
 * The filter dimensions (Madzhab / Grade / Matn-Sharh) and their types are
 * owned by `./filters` — one list each, and the router narrows the model's
 * hints against the same ones retrieval is filtered by. Re-exported here so
 * the pack has one public surface.
 */
export {
  FILTER_DIMENSIONS,
  GRADES,
  MADZHABS,
  ROUTABLE_SOURCES,
  TEXT_LAYERS,
  relationOf,
  storeKeyOf,
  type FilterBinding,
  type Grade,
  type KajianQFilters,
  type Madzhab,
  type RoutableSource,
  type TextLayer,
} from "./filters";

export {
  TOTAL_SURAHS,
  TOTAL_AYAHS,
  ayahMetadata,
  formatQuranCitation,
  parseQuranCitation,
  surahSourceKey,
  ayahPairId,
  type QuranAyah,
  type QuranSurahMeta,
  type QuranCitation,
  type QuranAlignedPair,
  type SourceType,
} from "./quran-source";
export {
  cleanTranslation,
  parseSurahFile,
  parseSurahList,
  parseMorphology,
  assertAyahIntegrity,
  missingMorphologyCoverage,
  morphologyWordCountDiffs,
  type SurahFileAyah,
  type SurahListEntry,
} from "./quran-parse";
export {
  buildCorpus,
  bundleQuranSources,
  corpusWordCountDiffs,
  quranSourceParser,
  type QuranCorpus,
} from "./quran-ingest";
export {
  archiveFingerprint,
  quranPairSink,
  surahSummarizer,
  surahSummaryPrompt,
  type SummarizerProvider,
} from "./quran-llm";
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

// -- Embedding benchmark gate (ADR-0013/0014) ------------------------------
export {
  authorProbes,
  benchDocIdHadith,
  benchDocIdQuran,
  corpusFingerprint,
  hadithBenchDocs,
  parseEditions,
  quranBenchDocs,
  stratifiedSubset,
  strideSample,
  type DomainBenchDoc,
} from "./embed-bench-corpus";
export { EXPANSION_SYSTEM_PROMPT, expansionUserPrompt } from "./embed-bench-prompts";
export { DECISION_BENCH_PROMPTS, DECISION_BENCH_PROMPTS_IDENTITY } from "./decision-bench-prompts";
export { ungroundedArabicTokens } from "./summarizer-bench-grounding";

// -- Chat pipeline: Smart Router stages over the DARS seams ----------------
// (Filter vocabulary stays exported from the top of this barrel — chat stages
// import it via ./filters.) The stages 1–2 split across modules for the agentic
// caps: this barrel is the one public surface — `taxonomy` the vocabularies,
// `chat-router-output` the reply reader, `chat-router-prompt` the prompt and
// prior-turn window, `chat-router-routing` the route, `chat-subquery-admission`
// the one admission, `chat-router-decompose` the deterministic repair.
export {
  createKajianQRouter,
  extractJsonObject,
  ROUTER_BENCH_PROMPTS_IDENTITY,
  ROUTER_FOLLOW_UP_RULE,
  ROUTER_SYSTEM_PROMPT,
  routerCallFor,
  type RouterProvider,
} from "./chat-router";
export {
  readRouterReply,
  readRouterText,
  RouterReplySchema,
  type RouterReading,
  type RouterReply,
} from "./chat-router-output";
export {
  decomposeQuery,
  MAX_SUB_QUERIES,
  MIN_SUB_QUERIES,
  type DecompositionInput,
  type ModelSubQuery,
} from "./chat-router-decompose";
export {
  DAIF_TRAP_LABEL,
  GOLDEN_SET_LABELS,
  GOLDEN_SET_TAG_VOCABULARY,
  INTENTS,
  isIntent,
  isSubjectArea,
  SMOKE_COVERAGE_TAGS,
  SMOKE_HELD_OUT_IDS,
  SUB_QUERY_ORIGINS,
  SUB_QUERY_ROLES,
  SUBJECT_AREAS,
  type GoldenSetLabel,
  type Intent,
  type SubjectArea,
  type SubQueryOrigin,
  type SubQueryRole,
} from "./taxonomy";
export {
  EMBED_PURPOSE,
  createKajianQRetriever,
  type KajianQRetrieverDeps,
  type RetrieverEmbedder,
  type RetrieverStore,
  type StoreBridge,
} from "./chat-retriever";
export { CALLER_PRIORITY_ORIGIN } from "./chat-caller-priority";
export { hierarchyBonus, rrfFuse, RRF_K, HIERARCHY_BONUS } from "./chat-fusion";
// The loud unexpressible-dimension failure, the relaxation order, and the helpers.
export {
  FilterNotExpressibleError,
  RELAXATION_ORDER,
  filterEntries,
  metadataFilters,
  nextRelaxation,
} from "./chat-filter-policy";
export {
  SourceRoleNotExpressibleError,
  roleSources,
  routeFilters,
  sourceRoutingDetail,
  sourceTypesOf,
} from "./chat-source-routing";
export {
  DEFAULT_NEIGHBOUR_CAP,
  DEFAULT_NEIGHBOUR_RADIUS,
  NEIGHBOUR_EXPANSION_ORIGIN,
  expandVerseNeighbours,
} from "./chat-retriever-parts";
export {
  createKajianQAssembler,
  MACHINE_TRANSLATION_LABEL,
  renderEvidenceChunk,
} from "./chat-assembler";
export { chatSystemPrompt, chatUserPrompt, type ChatLanguage } from "./chat-prompts";
export {
  validateCitations,
  citationLabelsOf,
  citationCandidatesIn,
  normalizeCitationLabel,
  // The per-address rule's two public halves: `groundingLabelsFor` is what the
  // gate and the citations frame both read to decide what is grounded, and
  // `addressesNamedBy` is the declaration the eval's injected grammar seam
  // consumes, so the engine never re-derives what a Quran range names. Its
  // three states are the contract — `[]`, the declared addresses, and `null`
  // for a declared list that cannot be enumerated, which every consumer must
  // refuse.
  groundingLabelsFor,
  addressesNamedBy,
} from "./chat-citation-validator";
export {
  createKajianQGenerator,
  type GeneratorProvider,
  type StreamHandleLike,
} from "./chat-generator";
export {
  createKajianQReviewer,
  refusalTextFor,
  DEFAULT_REFUSALS,
  buildReviewMessages,
  REVIEWER_SYSTEM_PROMPT,
  parseReviewerVerdict,
  type ReviewerProvider,
  // The `refusal` event's trigger vocabulary, one home for the stage, the
  // route's `traceRefused` and the eval harness.
  type RefusalTrigger,
} from "./chat-reviewer";
// The triggers whose delivery is a Refusal, for a gate that must tell a delivered
// Refusal from the Content-free decline that shares the event kind.
export { DELIVERED_REFUSAL_TRIGGERS } from "./chat-refusal";
export { CITATION_SUPPORT_PURPOSE } from "./chat-reviewer-pregate";
// Eval quote fidelity: language-specific equivalences injected at the eval root.
export { QUOTE_EQUIVALENCES } from "./chat-quote-equivalences";
export {
  applyProductRules,
  dhaifWarning,
  ulamaDisclaimer,
  hasWeakWarning,
  type ProductRulesResult,
} from "./chat-postprocess";
export {
  buildChatStages,
  runChatPipeline,
  runChatPipelinePromise,
  runStoreEffect,
  type ChatPipelineDeps,
} from "./chat-pipeline";

// -- Surah-reference scoped expansion (ADR-0045) ---------------------------
export {
  SURAH_AYAH_COUNTS,
  SURAH_DESCRIPTION_ALIASES,
  SURAH_NAMES,
  normalizeSurahText,
  leadingArticle,
  withoutArticle,
  type SurahDescriptionAlias,
  type SurahName,
} from "./surah-names";
export { detectSurahReference, type SurahReference } from "./surah-reference";
export {
  DEFAULT_SCOPE_EXPANSION_CAP,
  SCOPE_EXPANSION_ORIGIN,
  SCOPE_KEY_SURAH,
  expandSurahScope,
  type ScopeBridge,
  type ScopeChildRow,
  type ScopeExpansion,
  type ScopeStore,
} from "./chat-scope-expansion";
// -- Citation-label lookup (ADR-0058) ---------------------------------------
export {
  CITATION_LOOKUP_ORIGIN,
  DEFAULT_LABEL_LOOKUP_CAP,
  lookupCitationLabels,
  type LabelLookup,
  type LabelLookupBridge,
  type LabelLookupStore,
} from "./chat-label-lookup";
export { asIsnad, asNarrator, type Isnad, type Narrator } from "./narrator";
