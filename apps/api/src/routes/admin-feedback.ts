import {
  adminFeedbackItemOf,
  adminFeedbackListOf,
  adminFeedbackSummaryOf,
  feedbackDetailPlan,
  feedbackListPlan,
  feedbackReviewPlan,
  feedbackStoreFilter,
  feedbackSummaryPlan,
  ADMIN_FEEDBACK_WINDOW_DAYS,
  QUEUE_PENDING_STATUS,
} from "../lib/admin-feedback";
import { serveFeedbackExport } from "../lib/admin-feedback-export";
import { withAdminRead } from "../lib/admin-route";
import { withAdminWrite } from "../lib/admin-write";
import { newRouter } from "../lib/guard";

/**
 * The feedback review queue (spec §4): list, decide, export.
 *
 * The queue is **manual and monthly**. Nothing here promotes a report, calls a model,
 * or touches the Golden Set: an operator records a decision, and the export hands the
 * reports plus their evidence to whoever reviews them offline — a human or an agent.
 *
 * Every route takes the admin guard first (ADR-0064): an unauthenticated caller must
 * not learn whether its query parsed, and no content is served unrecorded. The export
 * is a bulk read of personal data, so its access record is written after the set is
 * assembled and before the response ships, which is the one place the count is known.
 *
 * `GET /feedback/export` is registered before the parameterised route, so the literal
 * path is never read as a row id.
 */
export const adminFeedbackRoutes = newRouter()
  .get("/feedback", async (c): Promise<Response> => {
    const context = await withAdminRead(c, "feedback.list", () =>
      feedbackListPlan(new URL(c.req.url).searchParams),
    );
    if (context instanceof Response) return context;

    const query = context.read;
    const result = await context.store.runStore(
      context.store.fullStore.listAdminFeedback(feedbackStoreFilter(query), {
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      }),
    );
    c.header("Cache-Control", "no-store");
    return c.json(adminFeedbackListOf({ rows: result.rows, query, total: result.total }));
  })
  .get("/feedback/summary", async (c): Promise<Response> => {
    const context = await withAdminRead(c, "feedback.summary", feedbackSummaryPlan);
    if (context instanceof Response) return context;

    const summary = await context.store.runStore(
      context.store.fullStore.adminFeedbackSummary({
        status: QUEUE_PENDING_STATUS,
        windowDays: ADMIN_FEEDBACK_WINDOW_DAYS,
      }),
    );
    c.header("Cache-Control", "no-store");
    return c.json(adminFeedbackSummaryOf(summary));
  })
  .get("/feedback/export", (c) => serveFeedbackExport(c))
  .get("/feedback/:id", async (c): Promise<Response> => {
    const context = await withAdminRead(c, "feedback.detail", () =>
      feedbackDetailPlan(c.req.param("id")),
    );
    if (context instanceof Response) return context;

    const row = await context.store.runStore(
      context.store.fullStore.getAdminFeedback(context.read),
    );
    // A report erased between the queue read and this read is "no such report", the
    // same answer a malformed id gets: the id names nothing the queue can show.
    if (row === null) return c.json({ error: "not_found" }, 404);
    c.header("Cache-Control", "no-store");
    return c.json(adminFeedbackItemOf(row));
  })
  .post("/feedback/:id/review", async (c): Promise<Response> => {
    const id = c.req.param("id");
    const context = await withAdminWrite(c, "feedback.review", (body) =>
      feedbackReviewPlan(id, body),
    );
    if (context instanceof Response) return context;

    const updated = await context.store.runStore(
      context.store.fullStore.reviewFeedback({
        id: context.body.id,
        status: context.body.review.status,
        reason: context.body.review.reason ?? null,
      }),
    );
    if (updated === null) return c.json({ error: "not_found" }, 404);
    context.log.info("admin.feedback_reviewed", {
      status: context.body.review.status,
      hasReason: context.body.review.reason !== undefined,
    });
    c.header("Cache-Control", "no-store");
    return c.json(adminFeedbackItemOf(updated));
  });
