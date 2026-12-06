import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ADMIN_FEEDBACK_REASON_MAX_LENGTH, type AdminFeedbackItem } from "@app/contracts";
import { AdminClientError, reviewAdminFeedback } from "../../lib/admin-client";
import { t, type Locale } from "../../lib/i18n";

/**
 * The decision form: accept with an optional reason, reject with a required one.
 *
 * The server refuses a reasonless rejection (400), so the reject button is disabled
 * until the field holds text — the operator meets the rule before the request, and
 * the server's refusal stays the second line of defence. An accept may carry a
 * reason or none: acceptance records the report, and the note is what a reviewer
 * reads later.
 *
 * The answer is the updated row, handed to the queue's cache: the detail and the
 * list both re-render from the server's state, never from a local guess about what
 * a decision did.
 */
export function AdminFeedbackReview({
  locale,
  csrfToken,
  item,
  onReviewed,
}: {
  locale: Locale;
  csrfToken: string;
  item: AdminFeedbackItem;
  onReviewed: (updated: AdminFeedbackItem) => void;
}) {
  const [reason, setReason] = useState("");
  const trimmed = reason.trim();

  const review = useMutation({
    mutationFn: (status: "accepted" | "rejected") =>
      status === "accepted"
        ? reviewAdminFeedback(
            csrfToken,
            item.id,
            trimmed === "" ? { status } : { status, reason: trimmed },
          )
        : reviewAdminFeedback(csrfToken, item.id, { status, reason: trimmed }),
    onSuccess: (updated) => {
      setReason("");
      onReviewed(updated);
    },
  });

  const pendingStatus = review.isPending ? review.variables : undefined;

  return (
    <section data-testid="admin-feedback-review" className="space-y-2">
      <h3 className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
        {t(locale, "adminFeedbackReviewHeading")}
      </h3>
      <label className="block space-y-1 text-xs">
        <span className="block font-mono uppercase tracking-wide text-muted-foreground">
          {t(locale, "adminFeedbackReasonLabel")}
        </span>
        <textarea
          data-testid="admin-feedback-reason"
          className="min-h-16 w-full rounded-lg border border-rule bg-background px-2 py-1.5 text-sm"
          maxLength={ADMIN_FEEDBACK_REASON_MAX_LENGTH}
          placeholder={t(locale, "adminFeedbackReasonPlaceholder")}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <p className="text-xs text-muted-foreground">{t(locale, "adminFeedbackReasonRequired")}</p>
      <div className="flex items-center gap-3">
        <button
          type="button"
          data-testid="admin-feedback-accept"
          className="rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-accent-foreground disabled:opacity-50"
          disabled={review.isPending}
          onClick={() => review.mutate("accepted")}
        >
          {pendingStatus === "accepted"
            ? t(locale, "adminFeedbackReviewing")
            : t(locale, "adminFeedbackAccept")}
        </button>
        <button
          type="button"
          data-testid="admin-feedback-reject"
          className="rounded-lg border border-rule px-3 py-1.5 text-sm disabled:opacity-50"
          disabled={review.isPending || trimmed === ""}
          onClick={() => review.mutate("rejected")}
        >
          {pendingStatus === "rejected"
            ? t(locale, "adminFeedbackReviewing")
            : t(locale, "adminFeedbackReject")}
        </button>
      </div>
      {review.isError && (
        <p
          role="alert"
          data-testid="admin-feedback-review-error"
          className="text-sm text-muted-foreground"
        >
          {review.error instanceof AdminClientError && review.error.detail !== undefined
            ? review.error.detail
            : t(locale, "adminFeedbackReviewFailed")}
        </p>
      )}
    </section>
  );
}
