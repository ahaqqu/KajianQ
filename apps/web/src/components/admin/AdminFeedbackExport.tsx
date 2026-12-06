import { useMutation } from "@tanstack/react-query";
import { fetchAdminFeedbackExport, type AdminFeedbackQuery } from "../../lib/admin-client";
import { formatMessage, t, type Locale } from "../../lib/i18n";

/**
 * The export button: the filters currently applied, fetched as one JSON document and
 * handed to the browser as a download named by the server's `Content-Disposition`.
 * The download is the monthly review's deliverable — the report set plus the evidence
 * behind each answer — so it is the page's primary action, not a row's.
 *
 * The count the server put in the file is shown after the download, and a file
 * shorter than the filtered total says so: a reviewer given 50 of 200 reports must
 * know that before reading, not after.
 */
export function AdminFeedbackExport({
  locale,
  query,
  total,
}: {
  locale: Locale;
  query: AdminFeedbackQuery;
  /** Every report matching the filters, when the list has answered. */
  total: number | undefined;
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
          {total !== undefined && download.data.count < total && (
            <p
              data-testid="admin-feedback-export-partial"
              className="text-xs text-muted-foreground"
            >
              {formatMessage(locale, "adminFeedbackExportPartial", {
                count: download.data.count,
                total,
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
