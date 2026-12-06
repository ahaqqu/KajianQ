import type { AdminFeedbackItem } from "@app/contracts";
import { formatWhen, type Locale } from "../../lib/i18n";
import {
  feedbackCategoryLabel,
  feedbackRatingLabel,
  feedbackStatusLabel,
} from "./admin-feedback-labels";

/**
 * One report as the queue lists it: the question and the answer snippet, the review
 * state, why it was reported and when. Truncation is the list's job — the full text
 * belongs to the detail beside it, so a long answer never turns the queue into a
 * wall of prose an operator has to scroll past to reach the next row.
 *
 * The whole row is the button: the operator picks a report, there is nowhere else
 * on it to go.
 */
export function AdminFeedbackRow({
  locale,
  item,
  selected,
  onSelect,
}: {
  locale: Locale;
  item: AdminFeedbackItem;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <li>
      <button
        type="button"
        data-testid={`admin-feedback-${item.id}`}
        aria-current={selected ? "true" : undefined}
        className={`w-full px-4 py-3 text-left hover:bg-background ${selected ? "bg-background" : ""}`}
        onClick={() => onSelect(item.id)}
      >
        <span className="flex flex-wrap items-center gap-2 text-[11px]">
          <span
            data-testid={`admin-feedback-status-${item.id}`}
            data-status={item.status}
            className={`rounded-full px-2 py-0.5 font-mono uppercase tracking-[0.15em] ${statusTone(item.status)}`}
          >
            {feedbackStatusLabel(locale, item.status)}
          </span>
          <span className="text-muted-foreground">
            {feedbackCategoryLabel(locale, item.category)}
          </span>
          <span className="text-muted-foreground">{feedbackRatingLabel(locale, item.rating)}</span>
          <span className="text-muted-foreground">
            {formatWhen(locale, new Date(item.createdAt))}
          </span>
        </span>
        <span className="mt-1 block truncate text-sm text-card-foreground">{item.question}</span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{item.answer}</span>
      </button>
    </li>
  );
}

/** The review state's tone: pending is an open slot, accepted a filled verdict, and
 * rejected the outlined one. */
function statusTone(status: AdminFeedbackItem["status"]): string {
  switch (status) {
    case "pending":
      return "border border-dashed border-border text-muted-foreground";
    case "accepted":
      return "border border-primary bg-primary text-primary-foreground";
    case "rejected":
      return "border border-accent text-accent";
  }
}
