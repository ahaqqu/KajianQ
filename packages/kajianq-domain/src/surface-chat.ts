/**
 * The chat-pipeline area of the pack's public surface: the filter vocabulary, the
 * router's reply reading and decomposition, retrieval and fusion, the assembler,
 * generation, the reviewer gate, the citation validator, the product rules, and the
 * pipeline runner.
 *
 * A re-export surface only: every member below is owned by the module it names.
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

// -- Chat pipeline: Smart Router stages over the DARS seams ----------------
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
  hasMachineTranslation,
  MACHINE_TRANSLATION_LABEL,
  renderEvidenceChunk,
} from "./chat-assembler";
export { chatSystemPrompt, chatUserPrompt, type ChatLanguage } from "./chat-prompts";
export {
  validateCitations,
  citationLabelsOf,
  citationClaimsOf,
  citationSpansIn,
  knownCitationLabels,
  knownLabelsByChunk,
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
  groundingEvidenceFor,
  // The draft's own work attribution: `citedWorkAt` reads the work text before
  // a citation span, `workTextsOf` is the vocabulary it reads against, and
  // `groundingEvidenceFor` returns the accepted label with the carriers a
  // consumer resolves the passage through — one decision for the gate, the
  // pre-gate and the frame.
  citedWorkAt,
  workTextsOf,
  addressesNamedBy,
  type CitationAttribution,
  type CitationClaims,
  type CitedWork,
  type GroundingEvidence,
  type WorkClaims,
  type WorkText,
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
export { DELIVERED_REFUSAL_TRIGGERS } from "./chat-refusal-delivery";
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
