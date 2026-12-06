import { useQuery } from "@tanstack/react-query";
import { fetchAdminFeedbackSummary } from "../../lib/admin-client";
import { formatMessage, formatNumber, t, type Locale } from "../../lib/i18n";
import { feedbackCategoryKeyLabel } from "./admin-feedback-labels";

/**
 * The queue's header: what is waiting, where the pending reports cluster, and how old
 * the oldest one is.
 *
 * It is an aggregate over the **whole queue**, so the numbers do not move when the
 * operator filters the list below it — a header that changed with a filter would be a
 * second, quieter version of the total the list already shows.
 *
 * The header never blocks the queue: a failed read is one muted line, and the list,
 * the decisions and the export keep working. A header nobody can read is not a reason
 * to hide the reports.
 */
export function AdminFeedbackSummary({ locale }: { locale: Locale }) {
  const query = useQuery({
    queryKey: ["admin-feedback-summary"],
    queryFn: ({ signal }) => fetchAdminFeedbackSummary(signal),
  });

  if (query.isError) {
    return (
      <p
        role="alert"
        data-testid="admin-feedback-summary-error"
        className="text-xs text-muted-foreground"
      >
        {t(locale, "adminFeedbackSummaryFailed")}
      </p>
    );
  }
  if (query.data === undefined) return null;

  const { byStatus, pendingByCategory, oldestPendingAt, reportedLast30Days } = query.data;
  const reasons = Object.entries(pendingByCategory)
    .filter(([, count]) => count > 0)
    .sort((left, right) => right[1] - left[1]);
  const oldestDays =
    oldestPendingAt === null
      ? null
      : Math.max(1, Math.ceil((Date.now() - oldestPendingAt) / 86_400_000));

  return (
    <section data-testid="admin-feedback-summary" className="space-y-2">
      <h2 className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
        {t(locale, "adminFeedbackSummaryHeading")}
      </h2>
      <div className="grid grid-cols-3 gap-3">
        <Stat
          locale={locale}
          testid="pending"
          label={t(locale, "adminFeedbackStatus_pending")}
          value={byStatus.pending}
        />
        <Stat
          locale={locale}
          testid="accepted"
          label={t(locale, "adminFeedbackStatus_accepted")}
          value={byStatus.accepted}
        />
        <Stat
          locale={locale}
          testid="rejected"
          label={t(locale, "adminFeedbackStatus_rejected")}
          value={byStatus.rejected}
        />
      </div>
      <p data-testid="admin-feedback-summary-age" className="text-xs text-muted-foreground">
        {oldestDays === null
          ? t(locale, "adminFeedbackSummaryEmpty")
          : formatMessage(locale, "adminFeedbackSummaryOldest", { days: oldestDays })}
        {" · "}
        {formatMessage(locale, "adminFeedbackSummaryLast30", { count: reportedLast30Days })}
      </p>
      {reasons.length > 0 && (
        <p data-testid="admin-feedback-summary-breakdown" className="text-xs text-muted-foreground">
          <span className="font-mono uppercase tracking-wide">
            {t(locale, "adminFeedbackSummaryByReason")}:{" "}
          </span>
          {reasons.map(([key, count], index) => (
            <span key={key}>
              {index > 0 ? " · " : ""}
              {feedbackCategoryKeyLabel(locale, key)}{" "}
              <strong className="font-semibold text-foreground">
                {formatNumber(locale, count)}
              </strong>
            </span>
          ))}
        </p>
      )}
    </section>
  );
}

/** One state's count. A tile, not a chart: three numbers an operator reads in one
 * glance, with the state's own label so the colours stay decorative. */
function Stat({
  locale,
  testid,
  label,
  value,
}: {
  locale: Locale;
  testid: string;
  label: string;
  value: number;
}) {
  return (
    <div
      data-testid={`admin-feedback-summary-${testid}`}
      className="rounded-xl border border-rule bg-card px-3 py-2"
    >
      <span className="block font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
        {label}
      </span>
      <span className="text-xl font-semibold text-card-foreground">
        {formatNumber(locale, value)}
      </span>
    </div>
  );
}
