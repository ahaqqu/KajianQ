-- 0004_model_role_assignments.sql — the deployment's serving assignment (ADR-0070).
--
-- The provider catalog (models.json) declares vendors, models, prices and each role's
-- default chain. This table is the operational choice layered over it: which
-- candidate(s) each role actually serves with. It is written only by the admin surface
-- and read on every chat request, so a save takes effect in every instance without a
-- deploy.
--
-- One row per (role, position): a role's rows are its ordered fallback chain. The
-- catalog's role set is the allowlist — a role name here that the catalog does not
-- declare is a wiring-time config fault, never a silently unused row — and an empty
-- table means "the catalog defaults", which is what a reset writes.
--
-- No content and no secret lives here: a row is a role name, a vendor key, a model id.

BEGIN;

CREATE TABLE model_role_assignments (
  role       text    NOT NULL CHECK (role <> ''),
  position   integer NOT NULL CHECK (position >= 0),
  provider   text    NOT NULL CHECK (provider <> ''),
  model_id   text    NOT NULL CHECK (model_id <> ''),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role, position)
);

COMMIT;
