-- 0004_feedback_review.down.sql — drop the review decision's columns.
ALTER TABLE feedback
  DROP COLUMN IF EXISTS review_reason,
  DROP COLUMN IF EXISTS reviewed_at;
