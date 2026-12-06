/**
 * The feedback queue's parts, one import for the queue itself: the row, the detail,
 * the export and the filter descriptors. The barrel keeps `AdminFeedbackQueue`
 * inside the agentic import cap without folding four components into one file.
 */
export { AdminFeedbackDetail } from "./AdminFeedbackDetail";
export { AdminFeedbackExport } from "./AdminFeedbackExport";
export { AdminFeedbackRow } from "./AdminFeedbackRow";
export { AdminFeedbackSummary } from "./AdminFeedbackSummary";
export { FEEDBACK_FILTERS } from "./admin-feedback-labels";
