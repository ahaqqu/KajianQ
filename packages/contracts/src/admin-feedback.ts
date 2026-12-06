import * as v from "valibot";
import { AdminTraceDetailSchema } from "./admin";
import { FeedbackCategorySchema } from "./feedback";

/**
 * The admin feedback review queue's wire shapes.
 *
 * The queue is a **manual** surface: a monthly sweep reads the reports, records a
 * decision on each one, and exports the set so a reviewer (human or agent) can read
 * the evidence offline. Nothing here promotes a report into the Golden Set, and no
 * shape in this module triggers a model call — the decision is stored, not acted on.
 *
 * The rows carry content (question and answer text), which the API reads from
 * `chat_messages`, never reconstructs from a trace. A thumb's anchor type is
 * `answer` (the whole answer is the element blamed); a flag names one trace element.
 */

/** The review state a report moves through. `pending` is the inbox. */
export const AdminFeedbackStatusSchema = v.picklist(["pending", "accepted", "rejected"]);

export type AdminFeedbackStatus = v.InferOutput<typeof AdminFeedbackStatusSchema>;

/**
 * The element class a report names: the flag vocabulary plus `answer`, which a
 * thumb carries because it blames the answer as a whole (a thumb has no anchor id).
 */
export const AdminFeedbackAnchorTypeSchema = v.picklist([
  "answer",
  "chunk",
  "citation",
  "translation",
  "grade",
  "chain",
]);

export type AdminFeedbackAnchorType = v.InferOutput<typeof AdminFeedbackAnchorTypeSchema>;

/** The rejection reason's bound, in code points; an acceptance's is optional. */
export const ADMIN_FEEDBACK_REASON_MAX_LENGTH = 1000;

/** One report as the queue lists it. */
export const AdminFeedbackItemSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  /** When the user submitted the report — the queue's own clock and sort key. */
  createdAt: v.number(),
  status: AdminFeedbackStatusSchema,
  rating: v.picklist(["up", "down"]),
  /** The flag's reason; null for a thumb. */
  category: v.nullable(FeedbackCategorySchema),
  anchorType: AdminFeedbackAnchorTypeSchema,
  /** The trace element the flag names; null for a thumb (`anchorType: "answer"`). */
  anchorId: v.nullable(v.string()),
  freeText: v.nullable(v.string()),
  /** When the decision was taken, and the operator's note; both null while pending. */
  reviewedAt: v.nullable(v.number()),
  reviewReason: v.nullable(v.string()),
  /** The answer's message id and the trace that holds its evidence. */
  messageId: v.string(),
  traceId: v.string(),
  question: v.string(),
  answer: v.string(),
});

export type AdminFeedbackItem = v.InferOutput<typeof AdminFeedbackItemSchema>;

export const AdminFeedbackListSchema = v.object({
  items: v.array(AdminFeedbackItemSchema),
  /** Every report matching the filter, not only this page. */
  total: v.number(),
  page: v.number(),
  pageSize: v.number(),
});

export type AdminFeedbackList = v.InferOutput<typeof AdminFeedbackListSchema>;

/** The queue's filter and page, parsed from the query string. */
export const AdminFeedbackQuerySchema = v.object({
  status: v.optional(AdminFeedbackStatusSchema),
  category: v.optional(FeedbackCategorySchema),
  rating: v.optional(v.picklist(["up", "down"])),
  page: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1)), 1),
  pageSize: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100)), 25),
});

export type AdminFeedbackQuery = v.InferOutput<typeof AdminFeedbackQuerySchema>;

/**
 * The review decision. A rejection requires a reason: a closed report that says
 * nothing is indistinguishable from one nobody read.
 */
export const AdminFeedbackReviewSchema = v.variant("status", [
  v.object({
    status: v.literal("accepted"),
    reason: v.optional(v.pipe(v.string(), v.maxLength(ADMIN_FEEDBACK_REASON_MAX_LENGTH))),
  }),
  v.object({
    status: v.literal("rejected"),
    reason: v.pipe(
      v.string(),
      v.trim(),
      v.minLength(1),
      v.maxLength(ADMIN_FEEDBACK_REASON_MAX_LENGTH),
    ),
  }),
]);

export type AdminFeedbackReview = v.InferOutput<typeof AdminFeedbackReviewSchema>;

/**
 * The export a monthly review reads: every matching report with the same evidence
 * the admin detail view renders — the answer's trace frame, its calls and totals,
 * and the sources it cited with their passages. One document, so a reviewer can
 * judge the reports offline without another request per report.
 */
export const AdminFeedbackExportItemSchema = v.object({
  report: AdminFeedbackItemSchema,
  /** The answer's full evidence, or null when the trace behind it cannot be read —
   * the report is still exported, with the reason in `traceError`, so a reviewer
   * sees the gap instead of a silently shorter document. */
  trace: v.nullable(AdminTraceDetailSchema),
  traceError: v.nullable(v.picklist(["missing", "unparseable", "unreadable"])),
});

export type AdminFeedbackExportItem = v.InferOutput<typeof AdminFeedbackExportItemSchema>;

export const AdminFeedbackExportSchema = v.object({
  generatedAt: v.number(),
  /** The reports included; the route refuses a set larger than its cap. */
  count: v.number(),
  items: v.array(AdminFeedbackExportItemSchema),
});

export type AdminFeedbackExport = v.InferOutput<typeof AdminFeedbackExportSchema>;

/**
 * What is waiting, for the queue's header: the state counts, where the pending
 * reports cluster by reason class, how old the oldest one is, and how many arrived
 * in the last 30 days.
 *
 * It is an **aggregate over the whole queue**, not over the page on screen — the
 * list is filtered and paged, so a total computed from it would change as the
 * operator clicked a filter. The reason breakdown is a record keyed by the stored
 * category (`"none"` for a report with no category) rather than four named fields:
 * a reason class the catalog does not know must still be counted, never dropped
 * from a number the operator reads as "pending".
 */
export const AdminFeedbackSummarySchema = v.object({
  total: v.pipe(v.number(), v.integer(), v.minValue(0)),
  byStatus: v.object({
    pending: v.pipe(v.number(), v.integer(), v.minValue(0)),
    accepted: v.pipe(v.number(), v.integer(), v.minValue(0)),
    rejected: v.pipe(v.number(), v.integer(), v.minValue(0)),
  }),
  pendingByCategory: v.record(v.string(), v.pipe(v.number(), v.integer(), v.minValue(0))),
  /** Epoch ms of the oldest pending report, or null when the inbox is empty. */
  oldestPendingAt: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0))),
  /** Reports created in the last 30 days, whatever their state. */
  reportedLast30Days: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

export type AdminFeedbackSummary = v.InferOutput<typeof AdminFeedbackSummarySchema>;
