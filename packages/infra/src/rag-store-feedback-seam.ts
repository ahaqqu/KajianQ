import type { Effect } from "effect";
import type { Trace } from "@app/contracts";
import type { StoreError } from "@app/rag-core";

/** Feedback half of the `RagStore` seam; `RagStore` extends it, so consumers
 * see one unchanged seam. The anchor vocabulary is the CALLER's: `anchorType`,
 * `anchorId` and `category` are opaque pass-throughs the store persists
 * verbatim — the shared contract owns the vocabulary, the route enforces it. */

/** A persisted feedback row's insert shape; the server fills id/created_at. */
export type FeedbackInsert = {
  /** The answer message the feedback is about. */
  messageId: string;
  /** The user the feedback is attributed to; cascade-deletes. */
  userId: string;
  /** −1 or 1 (the column CHECK); anchored flags persist as −1. */
  rating: 1 | -1;
  anchorType: string;
  /** The trace element identifier, when the flag anchors one. */
  anchorId: string | null;
  category: string | null;
  freeText: string | null;
  /** The review-queue state; the store defaults to the queue's inbox state. */
  status?: string;
};

/** What a feedback flag anchors to: the answer's Trace, its owner, and the
 * answer text. `answerText` joins through `chat_messages.answer_trace_id` —
 * the client-facing `message_id` is the TRACE's key, not the chat row id. */
export type AnswerFeedbackTarget = {
  /** The trace's CANONICAL message id: the caller may have looked the target up
   * by either identifier, but the store keys the feedback row by this one. */
  messageId: string;
  /** The trace's owning user; null when unowned. */
  userId: string | null;
  trace: Trace;
  answerText: string | null;
};

/** The review queue's filter, as the store expresses it. The queue is manual and
 * monthly, so the read is deliberately simple: a state, a reason class, a rating. */
export type AdminFeedbackFilter = {
  /** A queue state (`pending` | `accepted` | `rejected`); compared verbatim. */
  status?: string;
  /** A flag's reason class; a thumb carries none. */
  category?: string;
  /** The stored smallint rating: 1 is a thumb up, -1 a thumb down or any flag. */
  rating?: 1 | -1;
};

/** One report as the queue lists it: the feedback row plus the answer it names.
 * The answer's question comes from the session's preceding user message; every
 * other fact lives on the trace, which the caller reads by `traceId`. */
export type AdminFeedbackRow = {
  id: string;
  /** When the user reported it — the queue's own clock and sort key. */
  createdAt: number;
  status: string;
  rating: 1 | -1;
  category: string | null;
  anchorType: string;
  anchorId: string | null;
  freeText: string | null;
  reviewedAt: number | null;
  reviewReason: string | null;
  messageId: string;
  traceId: string;
  question: string;
  answer: string;
};

export type AdminFeedbackPage = {
  rows: readonly AdminFeedbackRow[];
  /** Every report matching the filter, not only this page. */
  total: number;
};

/** One recorded decision. A rejection carries a reason; an acceptance may. */
export type FeedbackReviewInput = {
  id: string;
  status: "accepted" | "rejected";
  reason: string | null;
};

/**
 * The queue's aggregate, for the header the operator reads before filtering: the
 * whole queue, never the page on screen.
 *
 * The state and reason vocabularies are the caller's, not the engine's: statuses come
 * back as a record keyed by whatever the column holds, and the reason breakdown is
 * scoped to the state the caller named (`pending`, in the product). A report with no
 * category is counted under `"none"`, so the breakdown always sums to that state's
 * total instead of quietly dropping uncategorised reports.
 */
export type AdminFeedbackSummaryRow = {
  total: number;
  byStatus: Record<string, number>;
  /** Stored category (`"none"` when absent) → count, for the named state only. */
  byCategory: Record<string, number>;
  /** Epoch ms of the oldest report in the named state, or null when none. */
  oldestAt: number | null;
  /** Reports created in the caller's window, in any state. */
  reportedInWindow: number;
};

export interface RagStoreFeedback {
  /** Persist one feedback row (anonymous thumb or trace-anchored flag) against
   * an answer message and return the id of the stored row. What a repeat
   * submission answers is the response contract's (canonical:
   * `FeedbackResponseSchema.id`'s description). The `feedback.rating` column
   * admits only −1/1; the shared contract decides which wire shape maps to
   * which. */
  insertFeedback(input: FeedbackInsert): Effect.Effect<string, StoreError>;

  /** The feedback target for one answer message: the persisted Trace plus its
   * owning user id, or null when no trace exists. The caller validates the
   * anchor and the ownership; the store just fetches. */
  getAnswerFeedbackTarget(
    messageId: string,
  ): Effect.Effect<AnswerFeedbackTarget | null, StoreError>;
  /** The review queue's page: the reports matching the filter, newest first, with
   * the question and answer they name. Read-only; the operator's own decision is
   * written by `reviewFeedback`. */
  listAdminFeedback(
    filter: AdminFeedbackFilter,
    page: { limit: number; offset: number },
  ): Effect.Effect<AdminFeedbackPage, StoreError>;

  /** One report by id, or null when no such row exists. */
  getAdminFeedback(id: string): Effect.Effect<AdminFeedbackRow | null, StoreError>;

  /** Record the operator's decision on a report. The row is updated in place; a
   * report already decided can be re-decided, and the newest decision wins. */
  reviewFeedback(input: FeedbackReviewInput): Effect.Effect<AdminFeedbackRow | null, StoreError>;

  /** The queue's counts, over every report: the header the operator sees before any
   * filter is applied. `status` names the state whose age and reason breakdown are
   * reported and `windowDays` the recent window the arrival count covers, so the
   * engine carries neither the product's state vocabulary nor its window. */
  adminFeedbackSummary(input: {
    status: string;
    windowDays: number;
  }): Effect.Effect<AdminFeedbackSummaryRow, StoreError>;
}
