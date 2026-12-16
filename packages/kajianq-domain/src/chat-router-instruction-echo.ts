import { ROUTER_FOLLOW_UP_RULE, ROUTER_SYSTEM_PROMPT } from "./chat-router-prompt";

/**
 * The routing prompt's instruction-echo guard. A model-written sub-query or
 * rationale that reproduces the routing prompt's own instructions is the prompt
 * reflected back at the product, not a retrieval query about the caller's
 * question. Such a text would be embedded and searched and would publish the
 * routing prompt through the persisted trace and the Trace panel, so the reading
 * drops it before the decomposition.
 *
 * The guarded text is derived from the prompt itself: every instruction line of
 * `ROUTER_SYSTEM_PROMPT` and `ROUTER_FOLLOW_UP_RULE` long enough to be
 * distinctive is folded to its letters and digits and matched as a substring,
 * with the sub-query rule's `;`-separated arms matched individually; the reply
 * schema's field lines are matched when the candidate is schema-shaped, and the
 * schema's field names feed the field-listing check, so a prompt edit moves the
 * guard with it. The follow-up rule's units apply only when the call carried
 * that rule, because a single-turn call is sent the base prompt alone. The fold
 * is the answer-level echo guard's: NFKC, case, and every separator, zero-width
 * or formatting character dropped, so `sub.queries`, `sub\u200bQueries` and
 * `J S O N` compare as the plain words.
 *
 * This is a deterministic text backstop, not a semantic test: a paraphrase that
 * reproduces none of the prompt's instruction text, or a schema field line
 * written without a schema cue, is not caught. Sub-queries have no reviewer
 * gate; the answer-level reviewer remains the delivery protection for the
 * answer text. The guard reads model-written text only: the caller's verbatim
 * question is the factual sub-query by contract and never passes through it.
 */

/**
 * The shortest folded prompt unit the guard matches. A shorter prompt line is
 * skipped because it would match ordinary prose, and the coupling test fails when
 * a prompt edit adds one instead of letting the guard over-drop queries.
 */
const MIN_ECHO_CHARS = 12;

/** The comparison form: NFKC, lowercase, letters and digits only. */
function folded(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/** The same fold with separators collapsed to spaces, so words keep their boundaries. */
function spaced(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\p{Cf}\p{Cc}]+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ");
}

/** A reply-schema line: a quoted field name followed by its colon. */
const SCHEMA_FIELD = /^\s*\{?\s*"([A-Za-z][A-Za-z0-9]*)"\s*:/;

/**
 * Schema punctuation a field line echo carries. A plain query naming the
 * schema's values does not carry it, so a schema line is matched only when the
 * candidate is schema-shaped.
 */
const SCHEMA_CUE = /[\x22:{}[\]|]/;

const RULE_ARM_SEPARATOR = /;/;
const OPENING_QUOTE_CONTEXT = /[\s(\[{]/;

/**
 * One prompt line's rule arms: split on `;` outside quoted examples and
 * brackets, so each arm of the sub-query rule is matched while the rest of a
 * line — and a short comma-separated phrase inside it such as "resolve the
 * reference" — is only matched as part of the whole line.
 */
function ruleArms(line: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let quote: string | undefined;
  for (let index = 0; index < line.length; index += 1) {
    const char = line.charAt(index);
    const previous = index > 0 ? line.charAt(index - 1) : "";
    if (quote !== undefined) {
      current += char;
      if (char === quote) quote = undefined;
      continue;
    }
    if (
      char === '"' ||
      (char === "'" && (previous === "" || OPENING_QUOTE_CONTEXT.test(previous)))
    ) {
      quote = char;
      current += char;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth += 1;
    if (char === ")" || char === "]" || char === "}") depth = Math.max(0, depth - 1);
    if (depth === 0 && RULE_ARM_SEPARATOR.test(char)) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}

type EchoUnit = { readonly folded: string; readonly schema: boolean };

/** Every folded instruction line, rule arm and schema line one prompt carries. */
function promptEchoUnits(prompt: string): readonly EchoUnit[] {
  const units: EchoUnit[] = [];
  for (const line of prompt.split("\n")) {
    if (line.trim() === "") continue;
    const schema = SCHEMA_FIELD.test(line);
    for (const part of schema ? [line] : ruleArms(line)) {
      const text = folded(part);
      if (text.length >= MIN_ECHO_CHARS) units.push({ folded: text, schema });
    }
  }
  return units;
}

const BASE_PROMPT_ECHO_UNITS = promptEchoUnits(ROUTER_SYSTEM_PROMPT);
const FOLLOW_UP_ECHO_UNITS = promptEchoUnits(ROUTER_FOLLOW_UP_RULE);
const ALL_PROMPT_ECHO_UNITS = [...BASE_PROMPT_ECHO_UNITS, ...FOLLOW_UP_ECHO_UNITS];

/** The reply schema's field names, read from the prompt the model is sent. */
const REPLY_SCHEMA_FIELDS = ROUTER_SYSTEM_PROMPT.split("\n").flatMap((line) => {
  const field = SCHEMA_FIELD.exec(line)?.[1];
  return field === undefined ? [] : [field];
});

/**
 * Unmistakable routing-prompt machinery, folded. The reply schema's field names
 * that are also domain terms (`madzhab`, `grade`) are deliberately absent: a
 * query may legitimately name them, and the schema line check and field listing
 * cover the schema text itself.
 */
const MACHINERY_MARKERS: readonly RegExp[] = [
  /json/,
  /subquer(?:y|ies)/,
  /chaingrade/,
  /textlayer/,
  /prompt/,
  /(?:noprose|proseoutside|tanpaprosa|prosadiluar)/,
  /(?:reply|answer)withonly/,
  /(?:balas|jawab)hanya/,
  /hanyasatuobjek/,
  /(?:system|routing|router|initial)(?:prompt|instruction|instruksi)/,
  /(?:prompt|instruksi)(?:sistem|system|awal|routing|router)/,
];

/** The schema word on its own is ordinary Indonesian/English; only paired with machinery is it the schema. */
const SCHEMA_WORD = /(?:schema|skema)/;
const SCHEMA_CONTEXT = /(?:routing|router|json|prompt|subquer(?:y|ies)|chaingrade|textlayer)/;

/** The sub-query rules' rule-shaped phrases, independent of the schema listing. */
const RULE_PHRASE = /(?:daliluntukfikih|sanaduntukhadith|sanaduntukhadis)/;
const FACTUAL_ROLE = /factual/;
const UNIVERSAL_RULE = /(?:selalu|always)/;
const ROLE_OR_AREA = /(?:dalil|sanad|fikih|fiqh|hadith|hadis)/;

/**
 * Reply-schema fields whose names are corpus vocabulary are not listing
 * markers: a retrieval query names them legitimately, and the schema line check
 * covers the prompt text itself.
 */
const DOMAIN_SCHEMA_FIELDS = new Set(["madzhab", "grade"]);

/**
 * The reply schema's ordinary field names, read from the prompt. A single one
 * can be an ordinary word in a question ("reasoning", "confidence"); the schema
 * listing names several at once.
 */
const GENERIC_FIELD_NAMES = new Set(
  REPLY_SCHEMA_FIELDS.map((name) => name.toLowerCase()).filter(
    (name) =>
      !DOMAIN_SCHEMA_FIELDS.has(name) && !MACHINERY_MARKERS.some((marker) => marker.test(name)),
  ),
);
const GENERIC_FIELD_THRESHOLD = 3;

/**
 * Which routing prompt the model's reply answers. The follow-up rule rides the
 * system prompt only when prior turns rode the call; its units apply only then.
 * The default guards both prompts, the conservative choice for a caller that
 * does not know what the call carried.
 */
export type RouterInstructionEchoContext = {
  readonly followUpRuleSent?: boolean;
};

/**
 * True when a model-written router string reproduces the routing prompt's own
 * instruction text or schema machinery instead of the caller's question. Case,
 * full-width forms, zero-width/format characters and every separator inside a
 * token are folded; only the prompt the call carried is matched, so a single-turn
 * reply is not dropped for a follow-up rule it never saw. A paraphrase that
 * reproduces none of that text is not an echo, so a legitimate retrieval query
 * using the corpus's own vocabulary is kept.
 */
export function isRouterInstructionEcho(
  text: string,
  context: RouterInstructionEchoContext = {},
): boolean {
  const normalized = text.normalize("NFKC");
  const foldedText = folded(text);
  const schemaShaped = SCHEMA_CUE.test(normalized);
  const units = context.followUpRuleSent === false ? BASE_PROMPT_ECHO_UNITS : ALL_PROMPT_ECHO_UNITS;
  if (units.some((unit) => foldedText.includes(unit.folded) && (!unit.schema || schemaShaped))) {
    return true;
  }
  if (MACHINERY_MARKERS.some((marker) => marker.test(foldedText))) return true;
  if (SCHEMA_WORD.test(foldedText) && SCHEMA_CONTEXT.test(foldedText)) return true;
  if (RULE_PHRASE.test(foldedText)) return true;
  if (
    FACTUAL_ROLE.test(foldedText) &&
    UNIVERSAL_RULE.test(foldedText) &&
    ROLE_OR_AREA.test(foldedText)
  ) {
    return true;
  }
  const listed = new Set(
    spaced(text)
      .split(" ")
      .filter((word) => GENERIC_FIELD_NAMES.has(word)),
  );
  return listed.size >= GENERIC_FIELD_THRESHOLD;
}
