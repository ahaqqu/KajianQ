import {
  AdminFeedbackExportSchema,
  AdminFeedbackItemSchema,
  AdminFeedbackListSchema,
  AdminFeedbackSummarySchema,
  AdminFeedbackQuerySchema,
  AdminFeedbackReviewSchema,
  type AdminFeedbackExport,
  type AdminFeedbackExportFilter,
  type AdminFeedbackExportItem,
  type AdminFeedbackItem,
  type AdminFeedbackList,
  type AdminFeedbackSummary,
  type AdminFeedbackQuery,
  type AdminFeedbackReview,
} from "@app/contracts";
import type {
  AdminAccessSummary,
  AdminFeedbackFilter,
  AdminFeedbackRow,
  AdminFeedbackSummaryRow,
} from "@app/infra";
import * as v from "valibot";
import { isTraceRowId } from "./admin-query";
import type { AdminReadPlan } from "./admin-route";

/**
 * The review queue's request plans, kept beside the trace list's for the same reason:
 * the filter (what the store searches with) and the access summary (what the log
 * records) are projected from one descriptor list, so they cannot drift.
 *
 * The queue's dimensions are all **closed vocabularies** — a review state, a reason
 * class, a rating — so the summary records which one was applied as a presence flag,
 * never the value. The row a detail read or a review names is recorded as the opaque
 * id, exactly as the trace routes record theirs.
 */

/** The state the queue treats as its inbox. Named here, in the layer that owns the
 * product's vocabulary, and passed to the store so the engine carries none of it. */
export const QUEUE_PENDING_STATUS = "pending";

/** How far back the header's arrival count looks: the product's reporting window,
 * passed to the store with the state it counts. */
export const ADMIN_FEEDBACK_WINDOW_DAYS = 30;

export const ADMIN_FEEDBACK_EXPORT_DEFAULT = 50;
export const ADMIN_FEEDBACK_EXPORT_MAX = 100;

const EXPORT_LIMIT_SCHEMA = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(1),
  v.maxValue(ADMIN_FEEDBACK_EXPORT_MAX),
);

/** The rating filter maps the wire's thumb name onto the stored smallint: a thumb
 * down and every flag store −1, so `rating=down` selects both. */
function ratingOf(query: AdminFeedbackQuery): 1 | -1 | undefined {
  if (query.rating === undefined) return undefined;
  return query.rating === "up" ? 1 : -1;
}

/** One query-string parse for both reads. An unparsable query is a 400 answered only
 * behind the credential check (the caller runs this inside the guarded resolve). */
function parseQuery(params: URLSearchParams): AdminFeedbackQuery | null {
  const value = {
    status: params.get("status") ?? undefined,
    category: params.get("category") ?? undefined,
    rating: params.get("rating") ?? undefined,
    page: params.get("page") === null ? undefined : Number(params.get("page")),
    pageSize: params.get("pageSize") === null ? undefined : Number(params.get("pageSize")),
  };
  const parsed = v.safeParse(AdminFeedbackQuerySchema, value);
  return parsed.success ? parsed.output : null;
}

/** The filter dimensions a read applied, as presence flags — the access log's only
 * form for a closed vocabulary, so it never records which report was chased. */
function filterFlagsOf(
  query: AdminFeedbackQuery,
): Pick<AdminAccessSummary, "statusFiltered" | "categoryFiltered" | "ratingFiltered"> {
  return {
    ...(query.status === undefined ? {} : { statusFiltered: true }),
    ...(query.category === undefined ? {} : { categoryFiltered: true }),
    ...(query.rating === undefined ? {} : { ratingFiltered: true }),
  };
}

/** The list's record: the filter dimensions and the page it read. The queue has no
 * free-text dimension; `textSearch` is required by the log's shape. */
function listSummaryOf(query: AdminFeedbackQuery): AdminAccessSummary {
  return {
    textSearch: false,
    ...filterFlagsOf(query),
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** The export's record: the same dimensions and the row cap it read under. No page —
 * the export always reads from the first row, so a page in its record would describe
 * a read that did not happen. */
function exportSummaryOf(query: AdminFeedbackQuery, limit: number): AdminAccessSummary {
  return { textSearch: false, ...filterFlagsOf(query), feedbackLimit: limit };
}

/** The list: parse the query, name its filter dimensions in the log, page it. */
export function feedbackListPlan(params: URLSearchParams): AdminReadPlan<AdminFeedbackQuery> {
  const query = parseQuery(params);
  if (query === null) return { refuse: { status: 400, error: "invalid_request" } };
  return { summary: listSummaryOf(query), read: query };
}

/** One report by its row id. A value the `feedback.id` uuid column cannot hold is
 * answered as "no such report" rather than reaching the adapter's cast. */
export function feedbackDetailPlan(id: string): AdminReadPlan<string> {
  return isTraceRowId(id)
    ? { summary: { textSearch: false, feedbackId: id }, read: id }
    : { refuse: { status: 404, error: "not_found" } };
}

/** The store filter for the list's query, rating arm resolved to the stored smallint. */
export function feedbackStoreFilter(query: AdminFeedbackQuery): AdminFeedbackFilter {
  const rating = ratingOf(query);
  return {
    ...(query.status === undefined ? {} : { status: query.status }),
    ...(query.category === undefined ? {} : { category: query.category }),
    ...(rating === undefined ? {} : { rating }),
  };
}

/** The export: the same filter, plus the row cap. The cap is validated here rather
 * than clamped silently, so a request for more than the surface serves is a 400. */
export function feedbackExportPlan(
  params: URLSearchParams,
): AdminReadPlan<{ query: AdminFeedbackQuery; limit: number }> {
  const query = parseQuery(params);
  if (query === null) return { refuse: { status: 400, error: "invalid_request" } };
  const raw = params.get("limit");
  const requested = raw === null ? ADMIN_FEEDBACK_EXPORT_DEFAULT : Number(raw);
  const parsed = v.safeParse(EXPORT_LIMIT_SCHEMA, requested);
  if (!parsed.success) return { refuse: { status: 400, error: "invalid_request" } };
  return {
    summary: exportSummaryOf(query, parsed.output),
    read: { query, limit: parsed.output },
  };
}

/** The decision's body plus the row it names. The row id is validated here so the
 * adapter never receives a value its uuid cast cannot hold. */
export function feedbackReviewPlan(id: string, body: unknown): FeedbackReviewWritePlan {
  if (!isTraceRowId(id)) return { refuse: { status: 400, error: "invalid_request" } };
  const parsed = v.safeParse(AdminFeedbackReviewSchema, body);
  if (!parsed.success) return { refuse: { status: 400, error: "invalid_request" } };
  return { body: { id, review: parsed.output }, summary: { textSearch: false, feedbackId: id } };
}

/** The decision's plan, shaped like the write helper's own union without importing it
 * (the route hands this straight to `withAdminWrite`). */
export type FeedbackReviewWritePlan =
  | {
      body: { id: string; review: AdminFeedbackReview };
      summary: AdminAccessSummary;
    }
  | { refuse: { status: 400 | 413 | 415; error: string } };

/** One report as the queue lists it: the store row onto the wire item, parsed here so
 * the list, the detail and the review answer with one validated shape. A stored
 * smallint rating is the thumb's name, and the review fields stay null until a
 * decision exists. */
export function adminFeedbackItemOf(row: AdminFeedbackRow): AdminFeedbackItem {
  return v.parse(AdminFeedbackItemSchema, {
    id: row.id,
    createdAt: row.createdAt,
    status: row.status,
    rating: row.rating === 1 ? "up" : "down",
    category: row.category,
    anchorType: row.anchorType,
    anchorId: row.anchorId,
    freeText: row.freeText,
    reviewedAt: row.reviewedAt,
    reviewReason: row.reviewReason,
    messageId: row.messageId,
    traceId: row.traceId,
    question: row.question,
    answer: row.answer,
  });
}

/** The list payload: one page of items, its window, the store's total. Parsed
 * against the contract before it ships. */
export function adminFeedbackListOf(input: {
  rows: readonly AdminFeedbackRow[];
  query: AdminFeedbackQuery;
  total: number;
}): AdminFeedbackList {
  return v.parse(AdminFeedbackListSchema, {
    items: input.rows.map(adminFeedbackItemOf),
    page: input.query.page,
    pageSize: input.query.pageSize,
    total: input.total,
  });
}

/** The filter values the export document names. The document is the deliverable, so
 * it may state the filter that produced it; the access log records presence only. */
export function feedbackFilterOf(query: AdminFeedbackQuery): AdminFeedbackExportFilter {
  return {
    ...(query.status === undefined ? {} : { status: query.status }),
    ...(query.category === undefined ? {} : { category: query.category }),
    ...(query.rating === undefined ? {} : { rating: query.rating }),
  };
}

/** The export document, parsed against its contract before it ships: the reports it
 * carries, the filtered total they were drawn from, and the filter that produced it,
 * so a file shorter than its set says so. */
export function adminFeedbackExportOf(input: {
  generatedAt: number;
  items: readonly AdminFeedbackExportItem[];
  total: number;
  filters: AdminFeedbackExportFilter;
}): AdminFeedbackExport {
  return v.parse(AdminFeedbackExportSchema, {
    generatedAt: input.generatedAt,
    count: input.items.length,
    total: input.total,
    truncated: input.total > input.items.length,
    filters: input.filters,
    items: [...input.items],
  });
}

/** The header's plan: nothing to parse, and the log records that an unfiltered
 * aggregate ran — no dimension, no row id, and certainly no content. */
export function feedbackSummaryPlan(): AdminReadPlan<null> {
  return { summary: { textSearch: false }, read: null };
}

/** The store's aggregate onto the wire shape. The three state names live here, not
 * in the engine, and a status the product does not know is simply not one of the
 * three counters it publishes. */
export function adminFeedbackSummaryOf(row: AdminFeedbackSummaryRow): AdminFeedbackSummary {
  return v.parse(AdminFeedbackSummarySchema, {
    total: row.total,
    byStatus: {
      pending: row.byStatus[QUEUE_PENDING_STATUS] ?? 0,
      accepted: row.byStatus.accepted ?? 0,
      rejected: row.byStatus.rejected ?? 0,
    },
    pendingByCategory: row.byCategory,
    oldestAt: row.oldestAt,
    reportedInWindow: row.reportedInWindow,
  });
}
