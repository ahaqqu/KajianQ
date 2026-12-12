/**
 * The scoped-read area of the pack's public surface: surah-name resolution and
 * reference detection, the surah-scoped expansion, and the citation-label lookup.
 *
 * A re-export surface only: every member below is owned by the module it names.
 */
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
