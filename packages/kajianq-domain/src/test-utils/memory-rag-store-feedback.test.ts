import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { Effect } from "effect";
import { createMemoryRagStore } from "./memory-rag-store";

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * The stand-in's feedback-target read resolves the two ids the feedback route
 * accepts — the trace's `message_id` (TEXT, written canonically by the seam) and
 * a rehydrated chat row id (`chat_messages.id`, uuid, cast and therefore
 * case-insensitive). Both are message ids in one canonical form, so a re-cased
 * spelling of either reaches the same answer, and the target carries the
 * canonical value.
 *
 * Mutations these rows pin, in `memory-rag-store-feedback.ts`: drop
 * `canonicalMessageId` from the `traces` lookup and the re-cased trace row
 * reddens; drop `canonicalUuid` from the `chatMessages` lookup and the uppercase
 * row reddens (the trace arm's miss no longer falls through to the row).
 */

const TRACE_MESSAGE_ID = "7b1a712f-3990-46ce-9964-4eb344a867c5";
const TRACE_ROW_ID = "trace-row-1";
const DAY_MS = 24 * 60 * 60 * 1000;
/** The reopen lands two days after the original report, so a 1-day window
 * separates the two stamps instead of counting both. */
const REOPENED_REPORT_MS = 1_700_000_000_000;
const FIRST_REPORT_MS = REOPENED_REPORT_MS - 2 * DAY_MS;
/** A second report between the two: newer than the original stamp, older than
 * the reopened row, so queue order is observable in both directions. */
const SECOND_REPORT_MS = REOPENED_REPORT_MS - 60 * 60 * 1000;
const WINDOW_DAYS = 1;

/** One assistant answer: a trace plus the chat row that points at it. */
async function storeWithOneAnswer() {
  const store = createMemoryRagStore();
  await Effect.runPromise(
    store.insertAnswerTrace({
      messageId: TRACE_MESSAGE_ID,
      userId: "user-1",
      trace: { id: TRACE_ROW_ID, createdAt: 1_700_000_000_000, events: [] },
    }),
  );
  const chatRowId = await Effect.runPromise(
    store.insertChatMessage({
      sessionId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
      role: "assistant",
      content: "Allah Mahahidup.",
      answerTraceId: TRACE_ROW_ID,
    }),
  );
  return { store, chatRowId };
}

describe("memory RagStore feedback upsert reopens a decided report", () => {
  it("clears the decision when the same element is reported again", async () => {
    const store = createMemoryRagStore();
    const clock = vi.spyOn(Date, "now");
    clock.mockReturnValue(FIRST_REPORT_MS);
    const input = {
      messageId: TRACE_MESSAGE_ID,
      userId: "user-1",
      rating: -1 as const,
      anchorType: "citation",
      anchorId: "vol. 2, p. 14",
      category: "wrong_citation",
      freeText: "the note flags the wrong passage",
    };
    const id = await Effect.runPromise(store.insertFeedback(input));
    await Effect.runPromise(
      store.reviewFeedback({ id, status: "rejected", reason: "the user misread the citation" }),
    );
    const decided = await Effect.runPromise(store.getAdminFeedback(id));
    expect(decided?.status).toBe("rejected");
    expect(decided?.createdAt).toBe(FIRST_REPORT_MS);

    // A second report on the same answer lands an hour before the reopen: newer
    // than the original's stamp, so it leads the queue while that stamp is stale.
    clock.mockReturnValue(SECOND_REPORT_MS);
    const secondId = await Effect.runPromise(
      store.insertFeedback({ ...input, anchorId: "vol. 3, p. 22", freeText: "another note" }),
    );

    // At the reopened instant the original stamp is two days old: a one-day window
    // no longer counts it, and the second report sits ahead of it in the queue.
    clock.mockReturnValue(REOPENED_REPORT_MS);
    const summaryBefore = await Effect.runPromise(
      store.adminFeedbackSummary({ status: "pending", windowDays: WINDOW_DAYS }),
    );
    expect(summaryBefore.reportedInWindow).toBe(1);
    const queueBefore = await Effect.runPromise(
      store.listAdminFeedback({}, { limit: 10, offset: 0 }),
    );
    expect(queueBefore.rows.map((row) => row.id)).toEqual([secondId, id]);

    // The same (user, answer, element) is reported again: the row keeps its id and
    // resurfaces for the next sweep, with no verdict left on it. The adapter also
    // re-stamps created_at, so the report returns to the front of the queue and
    // into the window count rather than keeping its original age.
    const again = await Effect.runPromise(
      store.insertFeedback({ ...input, freeText: "reported again" }),
    );
    expect(again).toBe(id);
    const reopened = await Effect.runPromise(store.getAdminFeedback(id));
    expect(reopened?.status).toBe("pending");
    expect(reopened?.reviewedAt).toBeNull();
    expect(reopened?.reviewReason).toBeNull();
    expect(reopened?.freeText).toBe("reported again");
    expect(reopened?.createdAt).toBe(REOPENED_REPORT_MS);

    // The re-stamp is what restores both behaviours: the window counts the report
    // again, and it sorts ahead of the row that was newer than its old stamp.
    const summaryAfter = await Effect.runPromise(
      store.adminFeedbackSummary({ status: "pending", windowDays: WINDOW_DAYS }),
    );
    expect(summaryAfter.reportedInWindow).toBe(2);
    const queueAfter = await Effect.runPromise(
      store.listAdminFeedback({}, { limit: 10, offset: 0 }),
    );
    expect(queueAfter.rows.map((row) => row.id)).toEqual([id, secondId]);
  });
});

describe("memory RagStore feedback target resolves either message-id arm by case", () => {
  it("finds the answer for an UPPERCASE spelling of the chat row id", async () => {
    const { store, chatRowId } = await storeWithOneAnswer();
    const target = await Effect.runPromise(store.getAnswerFeedbackTarget(chatRowId.toUpperCase()));
    expect(target?.messageId).toBe(TRACE_MESSAGE_ID);
    expect(target?.userId).toBe("user-1");
    expect(target?.answerText).toBe("Allah Mahahidup.");
  });

  it("finds the answer for an UPPERCASE spelling of the trace's message_id", async () => {
    const { store } = await storeWithOneAnswer();
    const target = await Effect.runPromise(
      store.getAnswerFeedbackTarget(TRACE_MESSAGE_ID.toUpperCase()),
    );
    // The seam stores one canonical reference, so case is spelling, not identity.
    expect(target?.messageId).toBe(TRACE_MESSAGE_ID);
    expect(target?.answerText).toBe("Allah Mahahidup.");
  });
});
