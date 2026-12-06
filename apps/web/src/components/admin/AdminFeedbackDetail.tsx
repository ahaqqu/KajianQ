import type { AdminFeedbackItem } from "@app/contracts";
import { adminTraceHref } from "../../lib/admin-deep-link";
import { formatWhen, t, type Locale } from "../../lib/i18n";
import {
  feedbackAnchorLabel,
  feedbackCategoryLabel,
  feedbackRatingLabel,
  feedbackStatusLabel,
} from "./admin-feedback-labels";
import { AdminFeedbackReview } from "./AdminFeedbackReview";

/**
 * One report as the reviewer reads it: the full question and answer, the element the
 * reader blamed, what they wrote, the decision already recorded, and the link to the
 * answer's trace — the same deep link the trace browser writes, so a reviewer can
 * open the evidence behind the report.
 *
 * The flagged element shows its class and its id side by side. A thumb blames the
 * whole answer and carries no id, which the copy says rather than leaving a blank.
 */
export function AdminFeedbackDetail({
  locale,
  csrfToken,
  item,
  onReviewed,
  onOpenTrace,
}: {
  locale: Locale;
  csrfToken: string;
  item: AdminFeedbackItem;
  onReviewed: (updated: AdminFeedbackItem) => void;
  onOpenTrace: (traceId: string) => void;
}) {
  return (
    <article data-testid="admin-feedback-detail" className="space-y-4">
      <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div>
          <dt className="font-mono uppercase tracking-wide text-muted-foreground">
            {t(locale, "adminFeedbackDetailStatus")}
          </dt>
          <dd data-testid="admin-feedback-detail-status" className="text-sm">
            {feedbackStatusLabel(locale, item.status)}
          </dd>
        </div>
        <div>
          <dt className="font-mono uppercase tracking-wide text-muted-foreground">
            {t(locale, "adminFeedbackDetailRating")}
          </dt>
          <dd data-testid="admin-feedback-detail-rating" className="text-sm">
            {feedbackRatingLabel(locale, item.rating)}
          </dd>
        </div>
        <div>
          <dt className="font-mono uppercase tracking-wide text-muted-foreground">
            {t(locale, "adminFeedbackDetailCategory")}
          </dt>
          <dd data-testid="admin-feedback-detail-category" className="text-sm">
            {feedbackCategoryLabel(locale, item.category)}
          </dd>
        </div>
        <div>
          <dt className="font-mono uppercase tracking-wide text-muted-foreground">
            {t(locale, "adminFeedbackReportedAt")}
          </dt>
          <dd data-testid="admin-feedback-reported-at" className="text-sm">
            {formatWhen(locale, new Date(item.createdAt))}
          </dd>
        </div>
      </dl>

      <div className="space-y-1">
        <h3 className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
          {t(locale, "adminQuestionLabel")}
        </h3>
        <p data-testid="admin-feedback-question" className="text-sm">
          {item.question}
        </p>
        <h3 className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
          {t(locale, "adminAnswerLabel")}
        </h3>
        <p data-testid="admin-feedback-answer" className="text-sm whitespace-pre-wrap">
          {item.answer}
        </p>
      </div>

      <div className="space-y-1">
        <h3 className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
          {t(locale, "adminFeedbackAnchorLabel")}
        </h3>
        <p data-testid="admin-feedback-anchor" className="text-sm">
          {feedbackAnchorLabel(locale, item.anchorType)}
          {item.anchorId === null ? (
            <span className="text-muted-foreground">
              {" "}
              ({t(locale, "adminFeedbackAnchorWholeAnswer")})
            </span>
          ) : (
            <span className="font-mono text-[11px]"> {item.anchorId}</span>
          )}
        </p>
      </div>

      <div className="space-y-1">
        <h3 className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
          {t(locale, "adminFeedbackFreeTextLabel")}
        </h3>
        <p data-testid="admin-feedback-free-text" className="text-sm">
          {item.freeText ?? t(locale, "adminFeedbackFreeTextNone")}
        </p>
      </div>

      <div className="space-y-1">
        <h3 className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
          {t(locale, "adminFeedbackDecisionLabel")}
        </h3>
        <div data-testid="admin-feedback-decision" className="space-y-1 text-sm">
          {item.reviewedAt === null ? (
            <p>{t(locale, "adminFeedbackDecisionPending")}</p>
          ) : (
            <>
              <p>{feedbackStatusLabel(locale, item.status)}</p>
              <p className="text-muted-foreground">
                {t(locale, "adminFeedbackReviewedAt")}:{" "}
                {formatWhen(locale, new Date(item.reviewedAt))}
              </p>
              <p className="text-muted-foreground">
                {item.reviewReason ?? t(locale, "adminFeedbackDecisionNoReason")}
              </p>
            </>
          )}
        </div>
      </div>

      <a
        data-testid="admin-feedback-open-trace"
        href={adminTraceHref(item.traceId)}
        className="inline-block rounded-lg border border-rule px-3 py-1.5 text-sm underline underline-offset-4"
        onClick={(event) => {
          // The href is the shareable deep link; the click keeps the operator in the
          // SPA and switches the shell to the trace it names.
          event.preventDefault();
          onOpenTrace(item.traceId);
        }}
      >
        {t(locale, "adminFeedbackOpenTrace")}
      </a>

      <AdminFeedbackReview
        locale={locale}
        csrfToken={csrfToken}
        item={item}
        onReviewed={onReviewed}
      />
    </article>
  );
}
