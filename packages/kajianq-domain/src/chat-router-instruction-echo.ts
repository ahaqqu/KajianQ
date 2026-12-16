/**
 * The routing prompt's instruction-echo guard. A model-written sub-query or
 * rationale that names the router's own reply schema or sub-query rules is the
 * routing instructions reflected back at the product, not a retrieval query
 * about the caller's question. Such a text would be embedded and searched and
 * would publish the routing prompt through the persisted trace and the Trace
 * panel, so the reading drops it before the decomposition.
 *
 * The markers are the routing prompt's machine vocabulary — the reply schema's
 * field identifiers that are not also domain terms, the JSON envelope, the
 * sub-query rules' structural phrases — not a judgement on prose. A retrieval
 * query asks about the corpus's subject matter and names none of that machinery.
 * The guard reads model-written text only: the caller's verbatim question is the
 * factual sub-query by contract, so a question that happens to use one of these
 * words still reaches retrieval.
 */

/**
 * Unmistakable routing-prompt machinery. The reply schema's field names that are
 * also domain terms (`madzhab`, `grade`) are deliberately absent: a query may
 * legitimately name them, and the generic-field threshold below catches the
 * schema listing that carries several fields at once.
 */
const MACHINERY_MARKERS: readonly RegExp[] = [
  /\bjson\b/i,
  /\bsub[\s_-]*quer(?:y|ies)\b/i,
  /\bchain[\s_-]*grade\b/i,
  /\btext[\s_-]*layer\b/i,
  /\bprompt\b/i,
  /\b(?:no\s+prose|prose\s+outside|tanpa\s+prosa|prosa\s+di\s+luar)\b/i,
  /\b(?:reply|answer)\s+with\s+only\b/i,
  /\b(?:balas|jawab)\s+hanya\b/i,
  /\bhanya\s+satu\s+objek\b/i,
  /\b(?:system|routing|router|initial)\s+(?:prompt|instructions?|instruksi)\b/i,
  /\b(?:prompt|instruksi)\s+(?:sistem|system|awal|routing|router)\b/i,
];

/** The schema word on its own is ordinary Indonesian/English; only paired with machinery is it the schema. */
const SCHEMA_WORD = /\b(?:schema|skema)\b/i;
const SCHEMA_CONTEXT = /\b(?:routing|router|json|prompt|sub[\s_-]*quer(?:y|ies))\b/i;

/**
 * The reply schema's generic identifiers. One can be an ordinary word in a
 * question ("reasoning", "category"); the schema listing names several at once.
 */
const GENERIC_FIELD_MARKERS: readonly RegExp[] = [
  /\bintent\b/i,
  /\bcategory\b/i,
  /\bconfidence\b/i,
  /\breasoning\b/i,
];
const GENERIC_FIELD_THRESHOLD = 2;

/** The sub-query rules' rule-shaped phrases, independent of the schema listing. */
const RULE_PHRASE = /\b(?:dalil\s+untuk\s+fikih|sanad\s+untuk\s+hadith|sanad\s+untuk\s+hadis)\b/i;
const FACTUAL_ROLE = /\bfactual\b/i;
const UNIVERSAL_RULE = /\b(?:selalu|always)\b/i;
const ROLE_OR_AREA = /\b(?:dalil|sanad|fikih|fiqh|hadith|hadis)\b/i;

/**
 * True when a model-written router string names the routing prompt's own schema
 * or rules instead of the caller's question. Case, full-width forms and the
 * separators a model may use inside a field name are folded; a paraphrase that
 * names none of the prompt's machinery is not read as an echo, so no legitimate
 * retrieval query is dropped for using the corpus's own vocabulary.
 */
export function isRouterInstructionEcho(text: string): boolean {
  const normalized = text.normalize("NFKC");
  if (MACHINERY_MARKERS.some((marker) => marker.test(normalized))) return true;
  if (SCHEMA_WORD.test(normalized) && SCHEMA_CONTEXT.test(normalized)) return true;
  if (RULE_PHRASE.test(normalized)) return true;
  if (
    FACTUAL_ROLE.test(normalized) &&
    UNIVERSAL_RULE.test(normalized) &&
    ROLE_OR_AREA.test(normalized)
  ) {
    return true;
  }
  return (
    GENERIC_FIELD_MARKERS.filter((marker) => marker.test(normalized)).length >=
    GENERIC_FIELD_THRESHOLD
  );
}
