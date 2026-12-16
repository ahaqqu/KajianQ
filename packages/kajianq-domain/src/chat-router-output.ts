import * as v from "valibot";
import {
  GRADES,
  MADZHABS,
  TEXT_LAYERS,
  type KajianQFilters,
  type Madzhab,
  type TextLayer,
} from "./filters";
import { isIntent, isSubjectArea, type Intent, type SubjectArea } from "./taxonomy";
import type { ModelSubQuery } from "./chat-router-decompose";
import {
  isRouterInstructionEcho,
  type RouterInstructionEchoContext,
} from "./chat-router-instruction-echo";

/**
 * The router LLM's reply, read into the domain's classification vocabulary
 * (Smart Router stages 1–2, spec §3.3).
 *
 * The model's reply is free text and its values are free strings, so every
 * field is narrowed here: an unrecognized value is dropped rather than
 * force-matched into a wrong category, tag, or filter (the same rule the
 * hints already followed). Two exceptions are deliberate:
 *
 * - `intent` is required and must be in the vocabulary. It is the field the
 *   Trace presents as *the* classification, so an unusable one means the
 *   reply as a whole is unusable — the router then records the deterministic
 *   fallback instead of passing off an invented intent.
 * - `category` may be absent. It only steers which decomposition rules fire,
 *   and "no subject area was settled" is a real state the Trace can show,
 *   unlike a fabricated one.
 *
 * **A classification is not a filter.** Madzhab and TextLayer are read and
 * recorded on the Trace, but they are not `KajianQFilters`
 * dimensions: the corpus carries no row for them, so turning one into a
 * filter would ask the store for a match that can never exist. Only the
 * dimensions in `FILTER_DIMENSIONS` reach `filters`.
 *
 * A model-written sub-query or rationale that reproduces the routing prompt's
 * own instruction text (an instruction line or rule arm, a schema field line, or
 * a listing of the reply schema's fields) is instruction text reflected back,
 * not a retrieval query: the reader drops it here, before the decomposition and
 * the Trace (see `chat-router-instruction-echo.ts`). The guard is a deterministic
 * text backstop derived from the prompt and told which prompt the call carried,
 * so a single-turn reply is not dropped for the follow-up rule it never saw; a
 * paraphrase that reproduces none of it is not caught, and sub-queries have no
 * reviewer gate. The caller's verbatim question stays the factual sub-query by
 * contract and is never subject to that guard.
 */

/** One `subQueries` entry as the model may write it: a string, or an object. */
const SubQueryReplySchema = v.union([
  v.string(),
  v.object({
    text: v.pipe(v.string(), v.minLength(1)),
    role: v.optional(v.string()),
  }),
]);

/** The reply's JSON object. Keys the model omits take a safe default. */
export const RouterReplySchema = v.object({
  intent: v.pipe(v.string(), v.minLength(1)),
  category: v.optional(v.pipe(v.string(), v.minLength(1))),
  madzhab: v.optional(v.string()),
  grade: v.optional(v.string()),
  chainGrade: v.optional(v.string()),
  textLayer: v.optional(v.string()),
  confidence: v.optional(v.number()),
  reasoning: v.optional(v.string()),
  subQueries: v.optional(v.array(SubQueryReplySchema)),
});

export type RouterReply = v.InferOutput<typeof RouterReplySchema>;

/** The longest rationale kept on the Trace (a bound on model output). */
const MAX_REASONING_CHARS = 600;

/**
 * Extract the router LLM's JSON object. The reply must yield an object
 * carrying the contract's core key — the old first-`{`-to-last-`}` slice
 * accepted any stray-braced prose. `undefined` when extraction fails, so the
 * caller records the fallback instead of silently degrading.
 */
export function extractJsonObject(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    if (parsed !== null && typeof parsed === "object" && "intent" in parsed) return parsed;
    return undefined;
  } catch {
    return undefined;
  }
}

/** What the domain read out of one reply. */
export type RouterReading = {
  intent: Intent;
  category?: SubjectArea;
  /** The model's Madzhab classification, when it is usable — Trace content only. */
  madzhab?: Madzhab;
  /** The model's TextLayer classification, when it is usable — Trace content only. */
  textLayer?: TextLayer;
  /** The model's sub-queries, in its own order, with any instruction-like echo dropped. */
  modelSubQueries: readonly ModelSubQuery[];
  /** Effective retrieval filters: the caller's overrides win over the hints. */
  filters: KajianQFilters;
  /** The model's self-reported confidence in `intent`, when it is usable. */
  confidence?: number;
  /** The model's rationale for the classification, bounded and trimmed, absent when
   * it reproduces the routing prompt's instruction text. */
  reasoning?: string;
  /**
   * The Trace's opaque classification payload: the subject area, the Madzhab /
   * TextLayer classifications, and the effective filters. Built
   * once here so the trace and the routing decision can never disagree about
   * what was understood. The filter record retrieval runs with is the
   * `source_routing` event, and only `FILTER_DIMENSIONS` members can reach it.
   */
  attributes: Record<string, unknown>;
};

/**
 * Parse a raw reply into a reading, or `undefined` when the reply is unusable
 * — unparseable JSON, no JSON object, or a classification outside the
 * vocabulary. The caller records the deterministic fallback in that case.
 */
export function readRouterText(
  text: string,
  overrides: KajianQFilters,
  echoContext: RouterInstructionEchoContext = {},
): RouterReading | undefined {
  const parsed = v.safeParse(RouterReplySchema, extractJsonObject(text));
  return parsed.success ? readRouterReply(parsed.output, overrides, echoContext) : undefined;
}

/** Read a reply into the vocabularies, or `undefined` when it is unusable. */
export function readRouterReply(
  reply: RouterReply,
  overrides: KajianQFilters,
  echoContext: RouterInstructionEchoContext = {},
): RouterReading | undefined {
  const intent = isIntent(reply.intent) ? reply.intent : undefined;
  if (intent === undefined) return undefined;

  const category =
    reply.category !== undefined && isSubjectArea(reply.category) ? reply.category : undefined;

  // The caller's explicit filters ride through untouched. A key outside the
  // filter vocabulary — a retired dimension included — is rejected downstream
  // by `filterEntries` as a typed stage failure, never silently ignored, so a
  // stale caller filter cannot widen the search.
  const filters: KajianQFilters = { ...overrides };
  // Each filter dimension is a SET: the reply names at most one value per
  // dimension, so a hint is a one-element set and the store binds one shape for
  // every dimension (`metadata->>key = ANY($n::text[])`, spec §3.3 item 3). The
  // caller's explicit value wins over the hint.
  const grade = filters.grade ?? narrow(GRADES, reply.grade);
  if (grade !== undefined) filters.grade = grade;
  // The per-chain grade is a separate dimension from the flattened `grade`: a
  // question about transmission evidence asks "does a chain carry this grade",
  // and collapsing the two would let one hint constrain the other's evidence.
  // The caller's pin wins over the hint, as for every dimension.
  const chainGrade = filters.chainGrade ?? narrow(GRADES, reply.chainGrade);
  if (chainGrade !== undefined) filters.chainGrade = chainGrade;

  // Classifications the corpus cannot filter on: read into their vocabularies
  // and recorded on the reading, never copied into `filters`.
  const madzhab = narrow(MADZHABS, reply.madzhab)?.[0];
  const textLayer = narrow(TEXT_LAYERS, reply.textLayer)?.[0];

  const confidence =
    reply.confidence !== undefined &&
    Number.isFinite(reply.confidence) &&
    reply.confidence >= 0 &&
    reply.confidence <= 1
      ? reply.confidence
      : undefined;
  const normalizedReasoning = normalizeReasoning(reply.reasoning);
  const reasoning =
    normalizedReasoning !== undefined && !isRouterInstructionEcho(normalizedReasoning, echoContext)
      ? normalizedReasoning
      : undefined;

  const attributes: Record<string, unknown> = {};
  if (category !== undefined) attributes["category"] = category;
  if (madzhab !== undefined) attributes["madzhab"] = madzhab;
  if (textLayer !== undefined) attributes["textLayer"] = textLayer;
  Object.assign(attributes, filters);

  return {
    intent,
    ...(category !== undefined ? { category } : {}),
    ...(madzhab !== undefined ? { madzhab } : {}),
    ...(textLayer !== undefined ? { textLayer } : {}),
    modelSubQueries: (reply.subQueries ?? [])
      .map((entry) =>
        typeof entry === "string"
          ? { text: entry }
          : { text: entry.text, ...(entry.role !== undefined ? { role: entry.role } : {}) },
      )
      .filter((entry) => !isRouterInstructionEcho(entry.text, echoContext)),
    filters,
    ...(confidence !== undefined ? { confidence } : {}),
    ...(reasoning !== undefined ? { reasoning } : {}),
    attributes,
  };
}

/** A blank or whitespace-only rationale is no rationale. */ function normalizeReasoning(
  raw: string | undefined,
): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  return trimmed.length > MAX_REASONING_CHARS ? trimmed.slice(0, MAX_REASONING_CHARS) : trimmed;
}

/** A free-string hint narrowed to a declared value, as a one-element set. */
function narrow<T extends string>(values: readonly T[], raw: string | undefined): T[] | undefined {
  return raw !== undefined && (values as readonly string[]).includes(raw) ? [raw as T] : undefined;
}
