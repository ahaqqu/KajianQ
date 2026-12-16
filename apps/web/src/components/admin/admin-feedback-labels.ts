import type { AdminFeedbackItem, FeedbackAnchor } from "@app/contracts";
import { t, type Locale, type MessageKey } from "../../lib/i18n";

/**
 * The feedback queue's human labels: one closed-vocabulary map per field, so a
 * server value the UI has no sentence for is a typecheck failure rather than a
 * blank cell. The copy itself lives in `i18n-messages-admin-feedback`; this module
 * only decides which key a wire value reads as.
 *
 * The filter descriptors live here too. The label maps cover every stored value,
 * a retired category included. The category filter offers only the contract's
 * live write vocabulary — the categories its anchor variants pair — so it keys
 * off that type, and a category entering or leaving the write contract fails the
 * typecheck until the filter follows.
 */
type Status = AdminFeedbackItem["status"];
type Rating = AdminFeedbackItem["rating"];
type Category = NonNullable<AdminFeedbackItem["category"]>;
type AnchorType = AdminFeedbackItem["anchorType"];

const STATUS_KEYS: { [S in Status]: MessageKey } = {
  pending: "adminFeedbackStatus_pending",
  accepted: "adminFeedbackStatus_accepted",
  rejected: "adminFeedbackStatus_rejected",
};

/** Every stored category keeps a label; `bad_machine_translation` is the retired
 * category a stored report may still carry. */
const CATEGORY_KEYS: { [C in Category]: MessageKey } = {
  wrong_citation: "adminFeedbackCategory_wrong_citation",
  irrelevant_chunk: "adminFeedbackCategory_irrelevant_chunk",
  bad_translation: "adminFeedbackCategory_bad_translation",
  questionable_grade: "adminFeedbackCategory_questionable_grade",
  bad_machine_translation: "adminFeedbackCategory_bad_machine_translation",
};

/** The categories a new report can carry — the categories the contract's anchor
 * variants pair, and the only ones the filter offers. */
const FILTERABLE_CATEGORY_KEYS: {
  [C in FeedbackAnchor["category"]]: MessageKey;
} = {
  wrong_citation: CATEGORY_KEYS.wrong_citation,
  irrelevant_chunk: CATEGORY_KEYS.irrelevant_chunk,
  bad_translation: CATEGORY_KEYS.bad_translation,
  questionable_grade: CATEGORY_KEYS.questionable_grade,
};

/** A thumb's own words are the product's words for the same two verdicts. */
const RATING_KEYS: { [R in Rating]: MessageKey } = {
  up: "feedbackUp",
  down: "feedbackDown",
};

const ANCHOR_KEYS: { [A in AnchorType]: MessageKey } = {
  answer: "adminFeedbackAnchor_answer",
  chunk: "adminFeedbackAnchor_chunk",
  citation: "adminFeedbackAnchor_citation",
  translation: "adminFeedbackAnchor_translation",
  grade: "adminFeedbackAnchor_grade",
  chain: "adminFeedbackAnchor_chain",
};

export function feedbackStatusLabel(locale: Locale, status: Status): string {
  return t(locale, STATUS_KEYS[status]);
}

/** A thumb carries no category; the column still says so rather than blanking. */
export function feedbackCategoryLabel(locale: Locale, category: Category | null): string {
  return category === null
    ? t(locale, "adminFeedbackCategoryNone")
    : t(locale, CATEGORY_KEYS[category]);
}

export function feedbackRatingLabel(locale: Locale, rating: Rating): string {
  return t(locale, RATING_KEYS[rating]);
}

export function feedbackAnchorLabel(locale: Locale, anchorType: AnchorType): string {
  return t(locale, ANCHOR_KEYS[anchorType]);
}

export type FeedbackFilterName = "status" | "category" | "rating";

type FeedbackFilterOption = { value: string; labelKey: MessageKey };

export type FeedbackFilter = {
  name: FeedbackFilterName;
  labelKey: MessageKey;
  /** The unfiltered choice first: "" never reaches the wire. */
  options: readonly FeedbackFilterOption[];
};

function optionsOf(keys: { [value: string]: MessageKey }): readonly FeedbackFilterOption[] {
  return [
    { value: "", labelKey: "adminAny" },
    ...Object.entries(keys).map(([value, labelKey]) => ({ value, labelKey })),
  ];
}

export const FEEDBACK_FILTERS: readonly FeedbackFilter[] = [
  {
    name: "status",
    labelKey: "adminFeedbackStatusFilter",
    options: optionsOf(STATUS_KEYS),
  },
  {
    name: "category",
    labelKey: "adminFeedbackCategoryFilter",
    options: optionsOf(FILTERABLE_CATEGORY_KEYS),
  },
  {
    name: "rating",
    labelKey: "adminFeedbackRatingFilter",
    options: optionsOf(RATING_KEYS),
  },
];

/** A breakdown key from the server: a category the labels know, the `"none"` bucket,
 * or a reason class this build has no sentence for — which reads as "Other" rather
 * than as a raw column value. */
export function feedbackCategoryKeyLabel(locale: Locale, key: string): string {
  if (key === "none") return t(locale, "adminFeedbackCategoryNone");
  return key in CATEGORY_KEYS
    ? t(locale, CATEGORY_KEYS[key as Category])
    : t(locale, "adminFeedbackCategoryOther");
}
