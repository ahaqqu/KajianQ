import { useMutation } from "@tanstack/react-query";
import { fetchAdminFeedbackExport, type AdminFeedbackQuery } from "../../lib/admin-client";
import { formatMessage, t, type Locale } from "../../lib/i18n";

/**
 * The export button: the filters currently applied, fetched as one JSON document and
 * handed to the browser as a download named by the server's `Content-Disposition`.
 * The download is the monthly review's deliverable — the report set plus the evidence
 * behind each answer — so it is the page's primary action, not a row's.
 *
 * The counts shown after the download are the document's own (`count`, `truncated`),
 * not the list's: a file that says it is partial says so wherever it is read, so the
 * reviewer does not have to infer it from another surface.
 */
export function AdminFeedbackExport({
  locale,
  query,
}: {
  locale: Locale;
  query: AdminFeedbackQuery;
}) {
  const download = useMutation({
    mutationFn: () => fetchAdminFeedbackExport(query),
    onSuccess: (file) => {
      const url = URL.createObjectURL(new Blob([file.json], { type: "application/json" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.filename;
      // The node has to be in the document for the click to save in every browser.
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    },
  });

  return (
    <div className="space-y-2">
      <button
        type="button"
        data-testid="admin-feedback-export"
        className="rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-accent-foreground disabled:opacity-50"
        disabled={download.isPending}
        onClick={() => download.mutate()}
      >
        {download.isPending
          ? t(locale, "adminFeedbackExporting")
          : t(locale, "adminFeedbackExport")}
      </button>
      {download.isSuccess && (
        <>
          <p data-testid="admin-feedback-export-done" className="text-xs text-muted-foreground">
            {formatMessage(locale, "adminFeedbackExportDone", { count: download.data.count })}
          </p>
          {download.data.truncated && (
            <p
              data-testid="admin-feedback-export-partial"
              className="text-xs text-muted-foreground"
            >
              {formatMessage(locale, "adminFeedbackExportPartial", {
                count: download.data.count,
                total: download.data.total,
              })}
            </p>
          )}
        </>
      )}
      {download.isError && (
        <p
          role="alert"
          data-testid="admin-feedback-export-error"
          className="text-sm text-muted-foreground"
        >
          {t(locale, "adminFeedbackExportFailed")}
        </p>
      )}
    </div>
  );
}
