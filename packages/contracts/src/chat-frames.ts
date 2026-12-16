import * as v from "valibot";
import { ChatChainSchema } from "./chat-chain";
import { ChatTraceFrameSchema } from "./chat-trace";

/**
 * Chat structured payloads: the SSE `citations` frame and the session
 * rehydration transcript, both derived server-side from the answer's persisted
 * trace. The request, meta and error payloads of the `/v1/chat` surface stay in
 * `./chat`.
 */

/**
 * One cited passage's display payload, derived SERVER-SIDE from the answer's
 * persisted trace (its `retrieval` chunk refs joined to the store's chunk rows):
 * the client never parses the answer text, so a label no retrieved chunk grounds
 * cannot reach the UI. There is ONE entry per distinct carrier, so a passage
 * repeated by the answer — or a range and its head, which share a carrier — ships
 * its Arabic, translation and chains once; `ChatCitationOccurrenceSchema` carries
 * the per-occurrence labels and order. `label` is the first occurrence's
 * normalized inline citation span as the answer wrote it (canonical `QS.`/`HR.`
 * markers, grade suffix stripped); a chip uses its own occurrence's label. Grade
 * values travel as plain strings — the grade vocabulary is domain data.
 */
export const ChatCitationSchema = v.object({
  label: v.pipe(v.string(), v.minLength(1)),
  /**
   * The chunk id of the passage this payload belongs to — the passage's
   * identity, never the row's. One address printed by two works is two labels on
   * different carriers, and a range and its head are two labels on one carrier;
   * one passage cited repeatedly keeps one carrier across all its occurrences.
   * The id is one of the answer trace's retrieval refs, so a citation still
   * cannot name a chunk the run never retrieved.
   */
  carrier: v.pipe(v.string(), v.minLength(1)),
  /** The Arabic original (canonical evidence layer); render RTL. */
  arabic: v.pipe(v.string(), v.minLength(1)),
  translation: v.optional(v.string()),
  grade: v.optional(v.pipe(v.string(), v.minLength(1))),
  /**
   * The passage's transmission rows, projected from the persisted
   * `chain_evidence` event. Absent means the run recorded none for this child —
   * never "the rows were read and dropped": the evidence frame carries every row
   * the read returned, in its order.
   */
  chains: v.optional(v.array(ChatChainSchema)),
  /**
   * True when the passage is chain-bearing but the retrieval budget left it
   * unread. A renderer must say the chains were not consulted and must not fall
   * back to `grade` for this citation: the flattened field names the passage,
   * not the rows nobody read.
   */
  chainsUnread: v.optional(v.boolean()),
  /**
   * True only when the chunk carries producer-marked machine provenance; an
   * absent flag is false. No corpus producer sets it, so a human translation
   * is never labelled machine-made.
   */
  machineTranslated: v.boolean(),
  source: v.optional(v.pipe(v.string(), v.minLength(1))),
});

export type ChatCitation = v.InferOutput<typeof ChatCitationSchema>;

/**
 * One grounded citation occurrence: the span's own label, the passage it opens,
 * and the half-open `[start, end)` range it occupies in the answer text.
 *
 * The range is the pairing key. A client renders the chip at that location
 * instead of searching for the label literally: the server normalizes spelling
 * (case, whitespace, fullwidth digits) and drops markdown formatting, so the
 * bytes it carries as `label` need not occur in the text. Location pairing also
 * makes a refused occurrence structurally unable to consume a later grounded
 * occurrence's passage: a refused span has no entry at all, and a grounded
 * repeat carries its own range. `label` remains the chip's text and the
 * feedback row's label half.
 */
export const ChatCitationOccurrenceSchema = v.object({
  label: v.pipe(v.string(), v.minLength(1)),
  carrier: v.pipe(v.string(), v.minLength(1)),
  start: v.pipe(v.number(), v.integer(), v.minValue(0)),
  end: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

export type ChatCitationOccurrence = v.InferOutput<typeof ChatCitationOccurrenceSchema>;

/**
 * The SSE `citations` frame payload, emitted after the answer's deltas and
 * before `done`, and with the same shape per assistant message on the
 * rehydration transcript.
 *
 * `citations` is the passage payload, one entry per distinct carrier, so a
 * passage cited many times is shipped once. `occurrences` is the carrier list in
 * span order: one entry per cited-and-grounded occurrence, each carrying its own
 * label, carrier and `[start, end)` range. The two lists are the
 * cited-and-grounded intersection, with occurrence identity as data: a client
 * renders each entry's chip at its own range rather than re-counting rendered
 * text, so spelling normalization and formatting stripping cannot shift it.
 *
 * `refusal` independently reports that the run's trace recorded a `refusal`
 * event — the answer is a Refusal or a Content-free decline — and never empties
 * the list, so a hybrid answer carries both. It is not a claim that the draft
 * was replaced: a pure refusal delivers the draft that already was the canonical
 * sentence, and a hybrid refusal the paid reviewer passed delivers that draft
 * with the product rules' copy appended; a hybrid the reviewer failed, could
 * not read, or was not called for delivers product copy in the draft's place,
 * as does every other refusing shape. `dhaifWarning` tells the UI to render the deterministic warning card
 * the answer text carries. `messageId` is the message this frame decorates — the
 * chat message id the transcript returns for the same answer.
 */
export const ChatCitationsFrameSchema = v.object({
  messageId: v.pipe(v.string(), v.minLength(1)),
  citations: v.array(ChatCitationSchema),
  occurrences: v.array(ChatCitationOccurrenceSchema),
  refusal: v.boolean(),
  dhaifWarning: v.boolean(),
});

export type ChatCitationsFrame = v.InferOutput<typeof ChatCitationsFrameSchema>;

/**
 * One rehydrated transcript message, mapped from the persisted chat rows. `id`
 * is `chat_messages.id` — the identity the live stream's `meta.messageId`
 * carried for that answer, so a rehydrated turn joins to the stream without a
 * translation table. An assistant message carries `citations` when its
 * persisted trace resolves to a frame, and the two-layer `trace` frame when its
 * trace derives to one; a user message (or an assistant message whose trace is
 * missing) carries neither and renders as plain text.
 */
export const ChatSessionMessageSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  role: v.picklist(["user", "assistant"]),
  content: v.string(),
  citations: v.optional(ChatCitationsFrameSchema),
  trace: v.optional(ChatTraceFrameSchema),
  /** Epoch milliseconds, as the store returns `created_at`. */
  createdAt: v.pipe(v.number(), v.integer()),
});

export type ChatSessionMessage = v.InferOutput<typeof ChatSessionMessageSchema>;

/** The `GET /v1/chat/sessions/:id/messages` response. */
export const ChatSessionMessagesSchema = v.object({
  sessionId: v.pipe(v.string(), v.minLength(1)),
  messages: v.array(ChatSessionMessageSchema),
  /**
   * True when the transcript was capped: the endpoint returns the newest tail
   * and omits older messages, so a client can tell it holds a tail.
   */
  truncated: v.boolean(),
});

export type ChatSessionMessages = v.InferOutput<typeof ChatSessionMessagesSchema>;
