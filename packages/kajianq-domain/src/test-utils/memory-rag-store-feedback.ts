import { Effect } from "effect";
import { FEEDBACK_INITIAL_STATUS } from "@app/contracts";
import {
  canonicalMessageId,
  type AdminFeedbackRow,
  type AnswerFeedbackTarget,
  type FeedbackInsert,
  type RagStore,
} from "@app/infra";
import { canonicalUuid } from "./memory-rag-store-uuid";

/** Feedback methods of the in-memory RagStore, sharing the main factory's maps by reference. */
export type MemoryFeedbackState = {
  chatMessages: Map<
    string,
    { sessionId: string; role: string; content: string; answerTraceId: string | null }
  >;
  /** Traces keyed by message id. */
  traces: Map<string, unknown>;
  /** Traces keyed by trace row id (the FK stand-in for answer_traces.id). */
  traceRows: Map<string, unknown>;
  /** Trace owners by message id, as inserted. */
  traceOwners: Map<string, string | null>;
  /** Trace owners by row id (the dual-id resolution the feedback route uses). */
  traceRowOwners: Map<string, string | null>;
  /** Trace row id → the canonical message id it was inserted under. */
  traceRowMessageIds: Map<string, string>;
  feedback: Map<
    string,
    FeedbackInsert & {
      id: string;
      createdAt?: number;
      reviewedAt?: number | null;
      reviewReason?: string | null;
    }
  >;
  nextId: () => number;
};

/** The adapter's `DO UPDATE SET` list: the columns a repeat submission rewrites.
 * Both upsert branches spread this one object, so a column added to the adapter's
 * DO UPDATE has one place to land here instead of two literals that drift. */
function upsertedRow(input: FeedbackInsert) {
  return {
    rating: input.rating,
    freeText: input.freeText,
    status: input.status ?? FEEDBACK_INITIAL_STATUS,
    createdAt: Date.now(),
    reviewedAt: null,
    reviewReason: null,
  };
}

export function memoryFeedbackMethods(
  state: MemoryFeedbackState,
): Pick<
  RagStore,
  | "insertFeedback"
  | "getAnswerFeedbackTarget"
  | "listAdminFeedback"
  | "getAdminFeedback"
  | "reviewFeedback"
  | "adminFeedbackSummary"
> {
  return {
    insertFeedback(input: FeedbackInsert) {
      return Effect.sync(() => {
        // Upsert mirroring the Postgres adapter's ON CONFLICT: one verdict per
        // (user, answer, element); a repeat updates rating/free text in place and
        // keeps the original row id, and it reopens the report — the queue state
        // resets with the decision that belonged to it, so a pending row never
        // carries a reviewed_at or a review_reason. The adapter also stamps
        // created_at = now(), which is what moves a reopened report to the front
        // of the queue and back into the window count; the double advances it
        // too, or a test that relies on reopen ordering pins the wrong behaviour.
        const key = (row: FeedbackInsert) =>
          `${row.userId}|${row.messageId}|${row.anchorType}|${row.anchorId ?? ""}|${row.category ?? ""}`;
        const upserted = upsertedRow(input);
        for (const [id, row] of state.feedback) {
          if (key(row) === key(input)) {
            state.feedback.set(id, { ...row, ...upserted });
            return id;
          }
        }
        // The production column is a uuid and the admin routes validate the shape
        // before the adapter sees it, so the double mints one too.
        const id = crypto.randomUUID();
        state.feedback.set(id, { ...input, ...upserted, id });
        return id;
      });
    },
    getAnswerFeedbackTarget(messageId) {
      return Effect.sync(() => {
        // Dual-id resolution: the answer's message id is written to both the
        // trace's `message_id` (the live stream's meta; stored canonically, a
        // TEXT column) and the chat row's `id` (uuid-typed, so that OR arm casts
        // and canonicalises case), but the store does not constrain them
        // equal — the id may address either. The Postgres adapter resolves both.
        const lookupId = canonicalMessageId(messageId);
        let trace = state.traces.get(lookupId);
        let owner = state.traceOwners.get(lookupId) ?? null;
        let chatRow = undefined;
        let canonicalId = lookupId;
        if (trace === undefined) {
          chatRow = state.chatMessages.get(canonicalUuid(messageId));
          const traceId = chatRow?.answerTraceId ?? null;
          if (traceId === null) return null;
          trace = state.traceRows.get(traceId);
          owner = state.traceRowOwners.get(traceId) ?? null;
          canonicalId = state.traceRowMessageIds.get(traceId) ?? lookupId;
        }
        if (trace === undefined) return null;
        const traceId = (trace as { id?: string }).id;
        const answerText =
          (chatRow ?? [...state.chatMessages.values()].find((m) => m.answerTraceId === traceId))
            ?.content ?? null;
        const target: AnswerFeedbackTarget = {
          // The trace's canonical message id: the caller keys the feedback row
          // by this, never by the looked-up alias.
          messageId: canonicalId,
          userId: owner,
          trace: trace as never,
          answerText,
        };
        return target;
      });
    },

    listAdminFeedback(filter, page) {
      return Effect.sync(() => {
        const rows = [...state.feedback.values()]
          .filter(
            (row) =>
              (filter.status === undefined || row.status === filter.status) &&
              (filter.category === undefined || row.category === filter.category) &&
              (filter.rating === undefined || row.rating === filter.rating),
          )
          .map(queueRowOf)
          // The adapter's ORDER BY: created_at DESC, id DESC. The id tiebreaker is
          // what keeps equal stamps deterministic instead of falling back to Map
          // insertion order, which the adapter does not guarantee.
          .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
        return {
          rows: rows.slice(page.offset, page.offset + page.limit),
          total: rows.length,
        };
      });
    },

    getAdminFeedback(id) {
      return Effect.sync(() => {
        const row = state.feedback.get(id);
        return row === undefined ? null : queueRowOf(row);
      });
    },

    adminFeedbackSummary({ status: inbox, windowDays }) {
      return Effect.sync(() => {
        const rows = [...state.feedback.values()];
        const byStatus: Record<string, number> = {};
        const byCategory: Record<string, number> = {};
        const cutoff = Date.now() - windowDays * 24 * 60 * 60 * 1000;
        let oldest: number | null = null;
        let inWindow = 0;
        for (const row of rows) {
          const status = row.status ?? FEEDBACK_INITIAL_STATUS;
          const createdAt = row.createdAt ?? 0;
          byStatus[status] = (byStatus[status] ?? 0) + 1;
          if (createdAt >= cutoff) inWindow += 1;
          if (status !== inbox) continue;
          const category = row.category ?? "none";
          byCategory[category] = (byCategory[category] ?? 0) + 1;
          if (oldest === null || createdAt < oldest) oldest = createdAt;
        }
        return {
          total: rows.length,
          byStatus,
          byCategory,
          oldestAt: oldest,
          reportedInWindow: inWindow,
        };
      });
    },
    reviewFeedback(input) {
      return Effect.sync(() => {
        const row = state.feedback.get(input.id);
        if (row === undefined) return null;
        const next = {
          ...row,
          status: input.status,
          reviewReason: input.reason,
          reviewedAt: Date.now(),
        };
        state.feedback.set(input.id, next);
        return queueRowOf(next);
      });
    },
  };

  /** The queue's projection of one stored report: the answer it names, the
   * question that produced it, and the trace row behind it. */
  function queueRowOf(
    row: FeedbackInsert & {
      id: string;
      createdAt?: number;
      reviewedAt?: number | null;
      reviewReason?: string | null;
    },
  ): AdminFeedbackRow {
    const messageId = canonicalMessageId(row.messageId);
    const traceRowId =
      [...state.traceRowMessageIds.entries()].find(([, mid]) => mid === messageId)?.[0] ??
      messageId;
    const answer =
      state.chatMessages.get(canonicalUuid(messageId)) ??
      [...state.chatMessages.values()].find((m) => m.answerTraceId === traceRowId);
    let question = "";
    if (answer !== undefined) {
      for (const message of state.chatMessages.values()) {
        if (message === answer) break;
        if (message.sessionId === answer.sessionId && message.role === "user") {
          question = message.content;
        }
      }
    }
    return {
      id: row.id,
      createdAt: row.createdAt ?? 0,
      status: row.status ?? FEEDBACK_INITIAL_STATUS,
      rating: row.rating,
      category: row.category,
      anchorType: row.anchorType,
      anchorId: row.anchorId,
      freeText: row.freeText,
      reviewedAt: row.reviewedAt ?? null,
      reviewReason: row.reviewReason ?? null,
      messageId,
      traceId: traceRowId,
      question,
      answer: answer?.content ?? "",
    };
  }
}
