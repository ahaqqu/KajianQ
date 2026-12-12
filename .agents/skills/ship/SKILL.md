---
name: ship
description: Use when deploying to staging, running pre-prod validation, promoting to production, or handling rollbacks. CI (GitHub Actions) runs DAST, fuzz, and smoke — this skill guides manual intervention.
disable-model-invocation: true
source: project
synced: 2026-08-29
---

# Ship — Deploy & Validate

Take a change from CI-green on `main` through staging validation to production, with smoke tests and a git-revert rollback path (Phase 8).

**The serving host is the netcup VPS** (a plain Bun process behind nginx). There
is one box, and its environment label is `staging`: **no production is
provisioned**, so a `prod` dispatch runs the same box through its approval gate
rather than a second host. The operator's as-is manual is
[`docs/VPS-OPERATIONS.md`](../../../docs/VPS-OPERATIONS.md), which is the authority
for anything below that drifts.

## Inputs

- [`docs/VPS-OPERATIONS.md`](../../../docs/VPS-OPERATIONS.md) §1 (deploy path), §2
  (Postgres, migrations, snapshots, backups), §3 (monitoring).
- [`docs/VPS-SETUP.md`](../../../docs/VPS-SETUP.md) — the box baseline, the
  deploy identity's key move, and retention verification. Host configuration
  itself lives in [ahaqqu/vps](https://github.com/ahaqqu/vps).
- `provision/vps/deploy/deploy.sh` — the deploy path itself (preflight → build →
  upload → helper swap → cron proof → smoke → doctor); `.github/workflows/deploy-vps.yml`
  — its CI trigger.
- `.github/workflows/staging.yml` — the post-deploy validation jobs.
- `docs/ARCHITECTURE.md` §8 (security scanning), §11 (availability), §12
  (reliability), §16 (tooling).

## Phases 1–4 are automated — do not hand-run them

The `Staging` workflow runs on every push/merge outside `paths-ignore`: it deploys via
the reusable `deploy-vps.yml`, then runs the Golden Set smoke; ZAP baseline and
Schemathesis fuzz are independent gates that run even when the smoke is red, and the
job still ends red on the smoke. The deploy script performs its own
post-deploy smoke (health, an anonymous-session mint, the SPA HTML check).

```
push/merge outside paths-ignore
  └─ Staging workflow
       ├─ deploy            → deploy-vps.yml → provision/vps/deploy/deploy.sh
       │                       preflight → build → upload → helper swap → smoke (public URL)
       └─ post deploy checks → Golden Set smoke → ZAP · Schemathesis (independent gates)
```

To deploy by hand (an operator action, or a re-run):

```bash
provision/vps/deploy/deploy.sh --env /etc/kajianq/deploy.env
# or a prod dispatch, which targets the protected `prod` environment:
gh workflow run "Deploy to VPS" -f environment=prod
```

`--dry-run` prints actions without writing; `--no-smoke` skips the smoke step. A prod
dispatch waits at the `prod` environment's required-reviewer gate — that
approval **is** the recorded sign-off.

Check the gates rather than re-running them locally:

```bash
gh run list --branch main --limit 5     # what ran on the merge commit
gh pr checks <pr>                       # the pre-merge picture
```

Expected green: `CI` (check, lint, test, boundary, agentic-limits, openapi,
size-limit, postgres:contract), `E2E` (BDD), `VPS restore drill`, and `Staging`.
A docs-only merge correctly produces none of the latter three. A tests-only merge
skips `VPS restore drill` and `Staging` — both ignore the whole test class — but
runs `E2E` whenever a changed file is under `tests/**` or is
`playwright.config.ts`: those two are the suite E2E executes and the config that
selects it, so a test-only merge inside them must still run E2E. Read the **last
code-bearing commit's** runs for a workflow that skipped, and do not read a skip
as a red.
**A red `Staging` deploy is the signal that the box did not take the new code** —
read its log (`gh run view <id> --log-failed`) instead of re-deploying blind. The
known-fatal class is a missing host precondition (below).

## Host preconditions your change might depend on

The deploy depends on things that live on the box, not in the repo. If one is
missing, the deploy fails **after** shipping the tree, so the previous code keeps
running.

**The deploy contract and the host configuration live in
[ahaqqu/vps](https://github.com/ahaqqu/vps) under `kajianq/`** — nginx, systemd
units and timers, logrotate, sudoers, the Postgres posture, journald retention
and env templates. Read that repository's ACCESS and DEPLOY docs before
touching anything host-level, and change the `kajianq` manifest there with its
tests and docs, not a copy under `provision/vps/`. A merged PR there is the
deploy: a root-owned applier fetches `main` on a timer and installs it as one
transaction. `kajianq-deploy` uploads `/srv/vps-incoming/kajianq.tar.gz` and
invokes the root helper, which verifies the artifact, swaps `/srv/kajianq`,
restarts `kajianq-api.service` and health-checks `/v1/health` (ADR-0065
decisions 1–3 and 7; the contract is
[ahaqqu/vps docs/DEPLOY.md](https://github.com/ahaqqu/vps/blob/main/docs/DEPLOY.md)).
The installed grant is exactly the helper's commands — deploy/rollback plus the
four bounded service verbs, the cron proof
`systemctl start kajianq-cron.service`, and the doctor diagnostics `nginx -t`
and `certbot certificates` — with no raw `systemctl restart
kajianq-api.service`: the helper owns that restart, and the deploy never issues
one (nor does it get a raw root shell). `provision/vps/deploy/deploy.sh` is this
repository's deploy path; the host applier, not this repository, owns every host
file. App code and its config stay here, and root-only env files under `/etc/`
hold the secrets and are never committed or copied in. **A green deploy includes
the shared `/srv/vps-ops/doctor.sh` sweep** — a red sweep or a missing doctor is
a failed deploy, not something to bypass.

- **The deploy identity and its grant.** `kajianq-deploy` with
  `/etc/sudoers.d/kajianq-deploy` (the `vps-deploy kajianq` helper and its
  bounded commands, above). The grant lives in
  [ahaqqu/vps](https://github.com/ahaqqu/vps) under `kajianq/` and is installed
  by that repository's applier; `tests/scripts/vps-hardening.test.mjs` pins the
  privileged calls `deploy.sh` may make, so a new one must land in the grant
  first.
- **`vars.VPS_USER` naming that account**, on the `staging` and `prod`
  environments — each carries its own copy, and no repository-level copy is kept:
  a shadowed copy is a silent fallback for a scope that loses its own
  ([`docs/VPS-OPERATIONS.md`](../../../docs/VPS-OPERATIONS.md) §1.4). Still set to
  the admin login, it fails as `Permission denied (publickey)`.
- **`/etc/kajianq/api.env`**, including `KAJIANQ_WEB_ROOT=/srv/kajianq/web` (its
  default resolves under the unit's `WorkingDirectory` and would 503 every SPA
  route while health stayed green) and the provider keys `DEEPSEEK_API_KEY`
  (generator/router **and** reviewer head) and `GEMINI_PAID_API_KEY` (embedder
  head). Without those two the reviewer or embedder stage fails with a typed
  error **while `/v1/health` and anonymous minting stay green** — so the deploy's
  own smoke does not prove they are present; the Golden Set smoke is what
  catches it.

Moving a key or a variable is
[`docs/VPS-SETUP.md`](../../../docs/VPS-SETUP.md) §2b–2c.

## Phase 5 — Privacy validation (before promote)

Run this once the automated gates are green on the commit you intend to promote.
It is a blocking gate on personal-data-touching releases (auth, chat, traces,
feedback, logging) — the same class of change that already requires DAST and
fuzz.

1. **Erasure flow** — create an anonymous session, send one message, then call
   `DELETE /v1/auth/me` with the session token. The response is a success, the
   session token no longer authenticates, and re-authenticating starts a fresh
   user with no transcript. This verifies the Art. 17 cascade (`deleteUserCascade`)
   still removes sessions, chat, traces, and feedback together.
2. **Privacy notice** — load `/about` on the live host and confirm a privacy
   section renders in both locales (no runtime error, no unrendered
   placeholder). This gate checks **presence and render only**; the notice's
   content accuracy is the About-page privacy notice ticket's deliverable
   (#179) — verify its copy against the Art. 30 record, not as part of this gate.

If erasure leaves any orphaned subtree row, or the notice fails to render, stop —
do not promote.

## Phase 6 — Promote to production

There is no separate production host to point DNS at: **the one box is the
`staging` deployment** and no production is provisioned, so this dispatch runs
that box through the approval gate. Promotion is:

```bash
gh workflow run "Deploy to VPS" -f environment=prod   # waits at the approval gate
```

What distinguishes it from a staging deploy is the GitHub environment: `prod`
carries the required-reviewer rule, and a dispatch resolves the `VPS_*` vars and
the deploy key from the scope it names — `staging` carries its own vars under the
same decision, and both point at the one box. The measured split of which scope
holds which value is §1.4 of [`docs/VPS-OPERATIONS.md`](../../../docs/VPS-OPERATIONS.md). The label itself is
cosmetic (the `env` field on log lines plus the health JSON; no behavioral gate
differs) and already reads `staging`; [`docs/VPS-OPERATIONS.md`](../../../docs/VPS-OPERATIONS.md)
§1.7 holds the recovery commands for a box built from the pre-fix template.

## Phase 7 — Smoke tests

The deploy script smokes the public URL through the proxy and TLS as its smoke step:
`GET /v1/health`, `POST /v1/auth/anonymous` (must contain `"token"`), and
`GET /chat` with `accept: text/html` (must be `<!doctype html>` — the check that
pins the shipped SPA, which a missing `KAJIANQ_WEB_ROOT` or a regressed
content-type would break while health stayed green).

Re-run a single check against the live host:

```bash
curl -sf https://<host>/v1/health
curl -sf -X POST https://<host>/v1/auth/anonymous | grep -o '"token"'
curl -sf -H 'accept: text/html' https://<host>/chat | grep -qi '<!doctype html'
```

A **refusal-delivery red is a coverage miss, not a per-question failure**: the
smoke and the full release run alike require their sample to have delivered at
least one refusal (SPECS §3.7), so a run that grounded every trap reddens with no
failed question in it — on the weekly cadence the checked-out head is not even
the deployed build. Inspect the run's trap rows and the persisted `refusal`
triggers, and re-run or re-curate as a recorded curation change, before treating
the red as a code regression and entering Phase 8. The gate stays fail-closed:
never disable it or relabel the sample to get green.

If a smoke fails, go to Phase 8.

## Phase 8 — Rollback

**The recorded rollback is git.** The deploy ships one content-hashed artifact
and the helper swaps the whole tree, so `git revert` plus a redeploy restores
the previous build; a manual helper rollback is not the recorded path.

```bash
git revert <bad-commit>          # on main, via a PR
# then let Staging deploy the revert, or dispatch it:
gh workflow run "Deploy to VPS" -f environment=prod
```

**When a real user base arrives, a rollback runway becomes a new ADR**, not an
improvisation. Do not build blue/green choreography into a hotfix.

If the box is broken rather than the code (a failed migration, a wedged unit),
that is [`docs/VPS-OPERATIONS.md`](../../../docs/VPS-OPERATIONS.md) §2–3 territory —
unit status, Postgres, the restore path — not this skill's Phase 8.

## Phase 9 — Environment cleanup

There is no separate environment to reset: the box is the `staging` deployment
and it is the only one, so there is one box and one database. What the
post-deploy jobs leave is their own test
residue — the Golden Set smoke writes `eval_runs`/`eval_results` rows and
`answer_traces`, and the ZAP/Schemathesis scans leave request residue. That
residue is expected and is not cleaned automatically; the pattern for checking it
is in [`docs/VPS-CUTOVER-RECORD.md`](../../../docs/VPS-CUTOVER-RECORD.md), and `DELETE
/v1/auth/me` covers any test _session_ you create by hand.

## Guards

- You MUST confirm the four gates green (`CI`, `E2E`, `VPS restore drill`,
  `Staging`) on the commit you promote, before promoting.
- You MUST run the Phase 5 privacy validation on personal-data-touching releases
  (auth, chat, traces, feedback, logging) and confirm the erasure flow cascades
  and the `/about` privacy section renders (copy accuracy is #179's deliverable).
- You MUST NOT hand-run the deploy to work around a red `Staging` job — read the
  failure first; the usual cause is a host precondition, and re-deploying cannot
  fix a missing grant or key.
- You MUST NEVER skip DAST or fuzz on security-sensitive changes (auth, user
  data) — check that they ran rather than assuming.
- You MUST never deploy to production from a branch that isn't `main`.
- You MUST NOT regenerate the deploy key pair to fix an auth failure; the private
  halves live only in the GitHub secret store. Fix the host side (runbook
  §2b–2c).
- Production changes that alter the reported privacy posture require the
  register, retention values, and the Art. 30 record to be true in the same PR
  — `/about` tells the same story or the PR pings #179.

## Completion criterion

Deploy is done when:

- [ ] The `Staging` workflow's deploy job is green (its smoke covers health, the
      anonymous mint, and the SPA HTML check through the public URL and TLS).
- [ ] `post deploy checks` are green: Golden Set smoke, ZAP (zero High/Medium),
      Schemathesis (zero server errors).
- [ ] `E2E` and `VPS restore drill` are green on the same commit.
- [ ] Privacy validation passes on personal-data-touching releases: erasure flow
      cascades, `/about` privacy section renders in both locales (copy accuracy
      owned by #179).
- [ ] For a QA-needed release (the manager's classification, `qa-phase`): the QA
      verdict is recorded on its QA ticket — `verified`, `not verified`, or
      `blocked` — with per-probe evidence and every defect it found carrying its
      own ticket. A green `Staging` run is not a verdict.
- [ ] Production dispatch approved at the `prod` gate and its deploy green.
- [ ] Any test session you created by hand is erased, or its non-erasure
      disclosed with its `sessionId`, contents and expiry (keep the token in a
      durable path — a lost token cannot be erased; `qa-phase` safety rails).
