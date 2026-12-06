import type { AdminFeedbackExportItem } from "@app/contracts";
import { adminTracePayload } from "./admin-detail";
import {
  adminFeedbackExportOf,
  adminFeedbackItemOf,
  feedbackExportPlan,
  feedbackFilterOf,
  feedbackStoreFilter,
} from "./admin-feedback";
import { readMirrorForTrace } from "./admin-model-config";
import { liveAdminRequest, recordOrRefuse, type AdminContext } from "./admin-route";

/**
 * `GET /v1/admin/feedback/export` — the queue as one document, for a monthly review
 * that happens offline. Kept out of the route module so both stay inside the import
 * cap, and because the export's order is its own: guard, parse, read, assemble, record,
 * ship.
 *
 * The export is a **bulk read of personal data** (a report carries the user's note and
 * the answer it names), so its access record is written after the set is assembled and
 * before the response ships — the one point at which the count is known. A read that
 * cannot be recorded is not served.
 *
 * A report whose trace cannot be read still ships: the item carries `trace: null` and
 * the reason in `traceError`, so the reviewer sees the gap in the same document rather
 * than a silently shorter one. A mirror that disagrees with the provider config
 * refuses the whole export (503): decorating every trace with a retired model or price
 * would make the evidence read as current.
 */
export async function serveFeedbackExport(c: AdminContext): Promise<Response> {
  const base = await liveAdminRequest(c, "feedback.export");
  if (base instanceof Response) return base;

  const plan = feedbackExportPlan(new URL(c.req.url).searchParams);
  if ("refuse" in plan) return c.json({ error: plan.refuse.error }, plan.refuse.status);
  const { query, limit } = plan.read;

  const page = await base.wiring.runStore(
    base.wiring.fullStore.listAdminFeedback(feedbackStoreFilter(query), { limit, offset: 0 }),
  );
  const mirror = await readMirrorForTrace(base.wiring);
  if (mirror.kind !== "current") {
    base.logger.error("admin.model_config_drift", {
      outcome: mirror.kind,
      route: "feedback.export",
    });
    return c.json(
      { error: mirror.kind === "config" ? "model_config_unavailable" : "model_config_drift" },
      503,
    );
  }

  const items: AdminFeedbackExportItem[] = [];
  for (const row of page.rows) {
    const lookup = await adminTracePayload({
      store: base.wiring,
      traceId: row.traceId,
      modelConfigs: mirror.rows,
      warn: (msg, fields) => base.logger.warn(msg, fields),
    });
    items.push(
      lookup.kind === "found"
        ? {
            report: adminFeedbackItemOf(row),
            trace: lookup.detail,
            passages: lookup.passages,
            traceError: null,
          }
        : { report: adminFeedbackItemOf(row), trace: null, passages: {}, traceError: lookup.kind },
    );
  }

  const refused = await recordOrRefuse(c, base, "feedback.export", {
    ...plan.summary,
    feedbackExported: items.length,
  });
  if (refused !== null) return refused;

  c.header("Cache-Control", "no-store");
  c.header(
    "Content-Disposition",
    `attachment; filename="kajianq-feedback-${new Date().toISOString().slice(0, 10)}.json"`,
  );
  return c.json(
    adminFeedbackExportOf({
      generatedAt: Date.now(),
      items,
      total: page.total,
      filters: feedbackFilterOf(query),
    }),
  );
}
