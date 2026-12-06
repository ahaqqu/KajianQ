import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAdminFeedback, type AdminFeedbackQuery } from "../../lib/admin-client";
import { formatMessage, t, type Locale } from "../../lib/i18n";
import {
  AdminFeedbackDetail,
  AdminFeedbackExport,
  AdminFeedbackRow,
  AdminFeedbackSummary,
  FEEDBACK_FILTERS,
} from "./admin-feedback-parts";

/**
 * The review queue: the filters, one server-paged page of reports, the export of
 * whatever is filtered, and the report the operator opened.
 *
 * Every dimension is a request parameter and the page is the server's window — the
 * browser never filters a cached copy, so "no matches" is the database's answer and
 * the totals are the store's. The rows hold no fetched state of their own; TanStack
 * Query owns the page and refreshes it after a decision, which is why a reviewed
 * report's new state appears in the list without a second client-side copy.
 *
 * The detail is derived from the page on screen rather than held separately: a
 * refetch after a decision is the source of truth, and a report the new filter no
 * longer matches disappears with the page that carried it.
 */
type Page = Awaited<ReturnType<typeof fetchAdminFeedback>>;

const PAGE_SIZE = "25";

const EMPTY_FILTERS = { status: "", category: "", rating: "" };

export function AdminFeedbackQueue({
  locale,
  csrfToken,
  onOpenTrace,
}: {
  locale: Locale;
  csrfToken: string;
  onOpenTrace: (traceId: string) => void;
}) {
  const [filters, setFilters] = useState<Record<string, string>>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const query: AdminFeedbackQuery = { ...filters, page: String(page), pageSize: PAGE_SIZE };
  const list = useQuery({
    queryKey: ["admin-feedback", query],
    queryFn: ({ signal }) => fetchAdminFeedback(query, signal),
  });

  const selected = list.data?.items.find((item) => item.id === selectedId);
  const filtered = filters.status !== "" || filters.category !== "" || filters.rating !== "";

  return (
    <section className="space-y-4">
      <p className="max-w-3xl text-sm text-muted-foreground">{t(locale, "adminFeedbackLead")}</p>

      <AdminFeedbackSummary locale={locale} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <div
            data-testid="admin-feedback-filters"
            className="grid grid-cols-1 gap-3 rounded-xl border border-rule bg-card p-4 sm:grid-cols-3"
          >
            {FEEDBACK_FILTERS.map((field) => (
              <label key={field.name} className="space-y-1 text-xs">
                <span className="block font-mono uppercase tracking-wide text-muted-foreground">
                  {t(locale, field.labelKey)}
                </span>
                <select
                  data-testid={`admin-feedback-filter-${field.name}`}
                  className="w-full rounded-lg border border-rule bg-background px-2 py-1.5 text-sm"
                  value={filters[field.name] ?? ""}
                  onChange={(event) => {
                    const value = event.target.value;
                    setFilters((current) => ({ ...current, [field.name]: value }));
                    setPage(1);
                  }}
                >
                  {field.options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {t(locale, option.labelKey)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>

          <div className="space-y-2 rounded-xl border border-rule bg-card p-4">
            <AdminFeedbackExport locale={locale} query={{ ...filters }} total={list.data?.total} />
            <p className="text-xs text-muted-foreground">{t(locale, "adminFeedbackExportNote")}</p>
          </div>

          {list.isPending && (
            <p data-testid="admin-feedback-loading" className="text-sm text-muted-foreground">
              {t(locale, "adminFeedbackLoading")}
            </p>
          )}

          {list.isError && (
            <p
              role="alert"
              data-testid="admin-feedback-error"
              className="text-sm text-muted-foreground"
            >
              {t(locale, "adminFeedbackError")}
            </p>
          )}

          {list.data !== undefined && (
            <>
              <p
                data-testid="admin-feedback-count"
                className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground"
              >
                {formatMessage(locale, "adminFeedbackResults", {
                  count: list.data.items.length,
                  total: list.data.total,
                })}
              </p>
              {list.data.items.length === 0 ? (
                <p data-testid="admin-feedback-empty" className="text-sm text-muted-foreground">
                  {t(locale, filtered ? "adminFeedbackEmpty" : "adminFeedbackEmptyAll")}
                </p>
              ) : (
                <ul
                  data-testid="admin-feedback-list"
                  className="divide-y divide-rule rounded-xl border border-rule bg-card"
                >
                  {list.data.items.map((item) => (
                    <AdminFeedbackRow
                      key={item.id}
                      locale={locale}
                      item={item}
                      selected={item.id === selectedId}
                      onSelect={setSelectedId}
                    />
                  ))}
                </ul>
              )}
              <div className="flex items-center gap-3 text-sm">
                <button
                  type="button"
                  data-testid="admin-feedback-prev"
                  className="rounded-lg border border-rule px-3 py-1.5 disabled:opacity-50"
                  disabled={page <= 1}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                >
                  {t(locale, "adminPrev")}
                </button>
                <span
                  data-testid="admin-feedback-page"
                  className="font-mono text-xs text-muted-foreground"
                >
                  {formatMessage(locale, "adminPageLabel", { page })}
                </span>
                <button
                  type="button"
                  data-testid="admin-feedback-next"
                  className="rounded-lg border border-rule px-3 py-1.5 disabled:opacity-50"
                  disabled={page * list.data.pageSize >= list.data.total}
                  onClick={() => setPage((current) => current + 1)}
                >
                  {t(locale, "adminNext")}
                </button>
              </div>
            </>
          )}
        </div>

        <section aria-live="polite">
          {selected === undefined ? (
            <p data-testid="admin-feedback-select-prompt" className="text-sm text-muted-foreground">
              {t(locale, "adminFeedbackSelectPrompt")}
            </p>
          ) : (
            <AdminFeedbackDetail
              locale={locale}
              csrfToken={csrfToken}
              item={selected}
              onOpenTrace={onOpenTrace}
              onReviewed={(updated) => {
                // The decision is already the server's answer; paint it into the page
                // on screen, then refetch so the row order and totals are the store's.
                queryClient.setQueryData<Page>(["admin-feedback", query], (current) =>
                  current === undefined
                    ? current
                    : {
                        ...current,
                        items: current.items.map((item) =>
                          item.id === updated.id ? updated : item,
                        ),
                      },
                );
                void queryClient.invalidateQueries({ queryKey: ["admin-feedback"] });
                // The header counts the whole queue, so a decision moves it too.
                void queryClient.invalidateQueries({ queryKey: ["admin-feedback-summary"] });
              }}
            />
          )}
        </section>
      </div>
    </section>
  );
}
