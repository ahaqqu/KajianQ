/**
 * The benchmark-fixture area of the pack's public surface: the embedding benchmark's
 * corpus and prompts, the decision benchmark's prompts and pins, and the summarizer
 * grounding check.
 *
 * A re-export surface only: every member below is owned by the module it names.
 */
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
export { decisionBenchPromptsPin, decisionBenchRunPin } from "./decision-bench-prompts";
export { ungroundedArabicTokens } from "./summarizer-bench-grounding";
