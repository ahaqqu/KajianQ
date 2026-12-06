-- 0005_feedback_review.sql — the human decision a feedback report receives.
--
-- The queue's states already live in `feedback.status`; this migration makes that
-- vocabulary a schema invariant, so the three states the admin surface reads and
-- filters are the only ones the table can hold. It also adds the rest of the
-- decision: when it was taken and the operator's reason, which a rejection
-- requires so a closed report is never closed silently. Both columns are nullable:
-- a pending report has neither, and a repeat submission clears both when it
-- reopens the report.
ALTER TABLE feedback
  ADD COLUMN IF NOT EXISTS reviewed_at    timestamptz,
  ADD COLUMN IF NOT EXISTS review_reason  text;

ALTER TABLE feedback
  ADD CONSTRAINT feedback_status_check
  CHECK (status IN ('pending', 'accepted', 'rejected'));
