import * as v from "valibot";
import { isWithinCodePointCap } from "./code-points";

/**
 * Chat API contracts: the `/v1/chat` request and meta surface — request body
 * validation plus the JSON error/meta payloads, shared by the route and the eval
 * harness client. The answer itself streams as SSE (`text/event-stream`); the
 * structured payloads a client renders live in `./chat-frames`.
 */

/**
 * The chat message ceiling, in Unicode code points — a hard COST bound, not a
 * UX nicety: the rate limiter caps request frequency, not request size
 * (ADR-0041), so without a ceiling a client can multiply what each accepted
 * question spends.
 *
 * Length is counted in code points on the RAW string, before any trim: the
 * bound is on what the client sends, not on what a later stage would strip.
 * Code points are JSON Schema's `maxLength` unit, so the published bound and
 * the parse are one rule.
 */
export const CHAT_MESSAGE_MAX_LENGTH = 2000;

/**
 * A chat session id as a REQUEST value: `chat_sessions.id` is a Postgres `uuid`
 * column, and the adapter's `${sessionId}::uuid` cast raises before the
 * ownership check can answer — so a malformed id is refused here (`400` on the
 * request body, the route's existing `404` on the rehydration path param)
 * rather than surfacing as a server fault. A format check only: a well-formed
 * but unknown or foreign UUID is no existence oracle.
 *
 * Deliberately NOT applied to the server-produced `sessionId` members: the
 * `RagStore` seam types chat session ids as opaque strings, and a response
 * assertion is not a boundary.
 */
export const ChatSessionIdSchema = v.pipe(
  v.string(),
  v.uuid(),
  v.description(
    "The chat session's UUID (`chat_sessions.id`). A value that is not a UUID is rejected with 400 invalid_request before the store or any pipeline stage runs; a well-formed but unknown or foreign UUID answers the same 404 as a session that does not exist.",
  ),
);

/**
 * The predicate form of `ChatSessionIdSchema`: the rehydration route's `:id`
 * guard reads the SAME rule as the request body, never a second regex.
 */
export const isChatSessionId = (value: string): boolean => v.is(ChatSessionIdSchema, value);

/**
 * The storability rule in the one form both of its readers share: a sequence of
 * UTF-16 code units that are neither U+0000 nor a surrogate, or well-formed
 * surrogate pairs.
 *
 * Runtime validation and the published API documentation read this same
 * string. A custom `v.check` predicate has no JSON-Schema form, so publishing
 * it would leave `message` a bare string and every client generated from
 * `/openapi.json` would believe a body the route must refuse is valid; this
 * pattern IS the rule, so the emitted schema's `pattern` and the parse cannot
 * drift apart.
 */
export const STORABLE_TEXT_PATTERN = String.raw`^(?:[^\u0000\uD800-\uDFFF]|[\uD800-\uDBFF][\uDC00-\uDFFF])*$`;

/**
 * Compiled once from the published source, deliberately without the `g`/`y`
 * flags: `test` then carries no `lastIndex` state between the boundary parse
 * and any caller reading the predicate.
 */
const STORABLE_TEXT = new RegExp(STORABLE_TEXT_PATTERN);

/**
 * Can the store hold this text unchanged? A message is written to a Postgres
 * `text` column, which is stored in the database encoding, so the value must
 * be UTF-8 encodable and NUL-free: U+0000 is legal JSON and legal UTF-8 but no
 * `text` value may carry it, and an unpaired surrogate cannot be encoded at
 * all — a write of one stores U+FFFD, a silently different message than the
 * client sent. Both are therefore refused at the contract, before auth, the
 * store or any pipeline stage, with the same `400 invalid_request` an
 * over-length body gets.
 *
 * The decision is `STORABLE_TEXT_PATTERN`'s, not a second reading of the rule:
 * a high surrogate is admitted only as the lead of a pair (an unpaired one,
 * including one at the end of the string, is refused rather than rewritten),
 * and a lone low surrogate is refused, exactly as the pattern says.
 *
 * Every other control character the admission treats as content-free (a `Cc`
 * like U+0001, a `Cf` zero-width space or joiner, whitespace, punctuation, an
 * emoji) IS storable, and stays exactly that: a message that is not a
 * question, declined deterministically rather than refused as a body.
 */
export function isStorableText(text: string): boolean {
  return STORABLE_TEXT.test(text);
}

/**
 * The `message` field: the user's question, and storable text (see
 * `isStorableText`). The bounds run first, so an over-length body reports the
 * length issue first; `minLength` publishes its bound as an action, while
 * `maxLength` is published by the `v.metadata` below, because `v.check`
 * publishes nothing — but `v.pipe` does not stop at a failed action, so the
 * pattern runs on every body that reaches the schema, over-length ones
 * included: one linear match over a string `JSON.parse` already produced.
 *
 * The ceiling is a code-point check, never `v.maxLength`: that action counts
 * UTF-16 code units, the wrong unit for the published bound, so it would refuse
 * a message the served `maxLength` admits — an astral character is one code
 * point and two units. `v.metadata` publishes the same constant as `maxLength`,
 * so the served document and the parse cannot drift apart.
 *
 * `v.regex` is deliberate, not a stylistic choice: `toOpenAPISchema` publishes
 * its `requirement.source` as the field's `pattern`, which is the one form
 * JSON Schema has for this rule. The schema a client reads and the parse the
 * route runs are then the same string.
 */
export const ChatMessageTextSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.check(
    (value) => isWithinCodePointCap(value, CHAT_MESSAGE_MAX_LENGTH),
    `A message is at most ${CHAT_MESSAGE_MAX_LENGTH} code points.`,
  ),
  v.metadata({ maxLength: CHAT_MESSAGE_MAX_LENGTH }),
  v.regex(
    STORABLE_TEXT,
    `A message must be storable as text: no U+0000 and no unpaired surrogate (1 to ${CHAT_MESSAGE_MAX_LENGTH} code points).`,
  ),
  v.description(
    `The user's question (1 to ${CHAT_MESSAGE_MAX_LENGTH} code points, the same unit JSON Schema maxLength counts), measured on the raw string with no trim — so a body that would only trim to the ceiling is still rejected, and a whitespace-only body inside the ceiling is accepted. An over-length message, and a message the store cannot hold as text (U+0000, an unpaired surrogate), are rejected with 400 invalid_request before auth, the store or any pipeline stage runs; the other control characters are storable and reach the content-free admission, which declines them deterministically instead of refusing the body.`,
  ),
);

export const ChatRequestSchema = v.object({
  message: ChatMessageTextSchema,
  /** Existing chat session to append to; absent = create a new session. */
  sessionId: v.optional(ChatSessionIdSchema),
  /** UI language hint; the answer language (ID default). */
  language: v.optional(v.picklist(["id", "en"])),
});

export type ChatRequest = v.InferOutput<typeof ChatRequestSchema>;

/** The streamed meta event payload (sent as the first SSE `meta` frame). */
export const ChatMetaSchema = v.object({
  sessionId: v.pipe(v.string(), v.minLength(1)),
  messageId: v.pipe(
    v.string(),
    v.minLength(1),
    v.description(
      "The answer's message id (`chat_messages.id`) — the value the rehydration transcript returns as the assistant message's `id` and both structured frames carry, so a client joins a live stream to history without translating id spaces.",
    ),
  ),
  traceId: v.pipe(
    v.string(),
    v.minLength(1),
    v.description(
      "The answer trace's row id (`answer_traces.id`, held on `chat_messages.answer_trace_id`) — a distinct id space from the message id, naming the evidence behind the answer.",
    ),
  ),
});

export type ChatMeta = v.InferOutput<typeof ChatMetaSchema>;

/** JSON error payload (validation/auth failures; successes stream instead). */
export const ChatErrorSchema = v.object({
  error: v.pipe(v.string(), v.minLength(1)),
});

export type ChatError = v.InferOutput<typeof ChatErrorSchema>;

/**
 * The structured payloads are defined in `./chat-frames` and published here
 * too: a consumer of this module path reads the same values, never a copy.
 */
export {
  ChatCitationOccurrenceSchema,
  ChatCitationSchema,
  ChatCitationsFrameSchema,
  ChatSessionMessageSchema,
  ChatSessionMessagesSchema,
  type ChatCitation,
  type ChatCitationOccurrence,
  type ChatCitationsFrame,
  type ChatSessionMessage,
  type ChatSessionMessages,
} from "./chat-frames";
