-- 0005_feedback_review.down.sql — drop the review decision's columns and the state check.
ALTER TABLE feedback
  DROP CONSTRAINT IF EXISTS feedback_status_check,
  DROP COLUMN IF EXISTS review_reason,
  DROP COLUMN IF EXISTS reviewed_at;
