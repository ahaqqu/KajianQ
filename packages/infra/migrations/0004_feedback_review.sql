-- 0004_feedback_review.sql — the human decision a feedback report receives.
--
-- The queue's states already live in `feedback.status` (pending/accepted/rejected).
-- These two columns carry the rest of the decision: when it was taken and the
-- operator's reason, which a rejection requires so a closed report is never
-- closed silently. Both are nullable: a pending report has neither.
ALTER TABLE feedback
  ADD COLUMN IF NOT EXISTS reviewed_at    timestamptz,
  ADD COLUMN IF NOT EXISTS review_reason  text;
