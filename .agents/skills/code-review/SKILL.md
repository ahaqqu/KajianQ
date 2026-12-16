---
name: code-review
description: Use when reviewing a pull request after it is created. The single review entry point — sets the review depth (normal for docs/skill-only changes, thermos mandatory for anything touching code) and verifies philosophy and guardrail compliance.
source: project
---

# Code Review

Use this skill when reviewing a pull request after it has been created. It is the single entry point for all review: the thermo passes are reached through this skill — always via `.agents/skills/thermos-with-comments/SKILL.md`, which posts the itemized findings on the PR.

## Review depth (determined by the change, not negotiated)

- **Normal** — this skill's philosophy and guardrail review only. Allowed only when the PR touches **no code**: docs, skills, agent-instruction files, ADRs, specs, and similar non-runtime surfaces.
- **Thermos (mandatory for code)** — if the diff touches any runtime code (`apps/`, `packages/`, `scripts/`, migrations, CI workflows), load `.agents/skills/thermos-with-comments/SKILL.md` and post its itemized findings, running both thermo passes yourself (security/correctness with `thermo-nuclear-review`, then maintainability with `thermo-nuclear-code-quality-review`) instead of delegating them to sub-reviewers: the provider allows three concurrent sessions with the manager as one of them, so one reviewer running both passes is what keeps a review inside the loop's budget. This is not optional and not a recommendation — a PR that changes code is always reviewed at thermos depth.

There is no third depth. If a PR mixes code and docs, thermos applies to the whole PR.

## Inputs

- The pull request diff, read through the API media type — `gh api -H "Accept: application/vnd.github.v3.diff" repos/{owner}/{repo}/pulls/<pr>`, or `git diff <base>..<head>` from a checkout. **Line anchors come from that diff**: `gh pr diff --patch` has served intermediate blobs of a live PR, and an anchor taken from it lands on code the head does not have.
- The numbers the change commits, checked against their own recipe: a count stated as a product multiplies out to the quoted total, and a differential count names the command that produced it. A figure that follows from neither its stated factors nor a re-runnable command is a finding, not a rounding difference.
- `docs/ARCHITECTURE.md` — verify the changes align with the principles (§1–§14 and §17–§18, including the KajianQ amendments).
- `AGENTS.md` — universal guardrails and Definition of Done.
- `.agents/skills/dars-pluggability/SKILL.md` and `.agents/skills/kajianq-traceability/SKILL.md` — the domain checklists and anti-pattern lists.

## Coverage claims

**A coverage claim is carried by construction, or it names the enumeration it rests on** — any universal the change carries (_every_ X, _never_ Y, "the set is empty", "no Z exists").

Read the mechanism that makes the universal true: where it is a hand-written list — the rules that fire, the producers of a value, the failure classes a response distinguishes, the cases a validator enumerates — the claim **is** the list, so report the member it is missing, or the enumeration the claim should be scoped to.

## Prompt-only guarantees

**A user-visible property a prompt asks for is a guarantee only when code enforces it** — answer language, refusal shape, tone, formatting. Read the prompt's request beside the acceptance criteria and the delivered output: the review names the deterministic backstop that enforces the property, or records the prompt-only risk as accepted. The answer language is the example — the generator prompt asks for the answer to match the question's language, the request's `language` field only selects which prompt and product copy the run uses, and no code checks the delivered prose.

## Philosophy alignment

Check the PR against the principles in `docs/ARCHITECTURE.md`. The KajianQ-specific ones that fail silently and deserve explicit verification:

- **Pluggable (§1)** — does the change work behind the seams (pipeline stages, `Provider`, `RagStore`, `ObjectStore`)? Is anything hardcoded that belongs in `model_configs` config?
- **Traceable (§2)** — every new LLM call records model identity, tokens, latency, and cost to the trace; the UI renders persisted trace records, not ad hoc reconstructions.
- **Cost (§3)** — price weighed in every model decision. Paid LLM/embedding APIs are accepted in the critical path — do not flag them as violations, but verify the choice is recorded (config + ADR if surprising) and cost is traced per query.
- **Domain boundary (§1 and §14 via `dars-pluggability`)** — no Islamic-domain logic, vendor names, or direct SQL in engine packages.
- **Scalable (§18)** — every durable byte stays in a shared store (Postgres, `ObjectStore`), the request path carries no client affinity, and SSE work stays request-scoped. New in-process state on the serving path needs one seam and a recorded trigger: a per-process counter or cache breaks the deployment's global guarantee silently, so check for module-level mutable state explicitly.

For the inherited principles (§5–§13), enumerate them from `docs/ARCHITECTURE.md` at review time and check the PR did not regress them — do not trust any summary in this file.

## Guardrail compliance

For each changed file, verify against `AGENTS.md` universal guardrails and the `guided-implementation` domain checklists:

- External service access through adapters in `packages/infra`; no direct `env.*` access in business logic.
- No vendor or model names outside `packages/infra` Provider adapters and `model_configs` config.
- No direct DB client imports outside the `RagStore` adapter and migrations; schema changes follow the RagStore migration conventions.
- New LLM calls traced (model identity, tokens, latency, cost); pipeline wiring through the `runPipeline` runner (`RunContext`), never hand-assembled traces.
- `text_raw` immutable; ingestion idempotent; Matn and Sharh never mixed in one chunk; disputed attributions quarantined or labeled.
- User-facing strings externalized for `en` and `id`; logging via the Logger adapter, no `console.log`; secrets via the root-owned `/etc/kajianq/api.env` (`EnvironmentFile=`, mode 0600), nothing committed.
- **Comments state the current code** (`AGENTS.md`) — flag as a finding, at the file and line: a ticket/PR/QA-probe/review-round number, commit or trace id, date, "used to"/"before this"/superseded-behaviour history, or a count that describes data (combination totals, corpus or chunk counts, timings, "N lines against the cap"). The fact behind a comment that a test, type, ADR, `SPECS.md` or skill already pins is a redundant comment, not documentation. A comment whose removal would lose the only statement of a live invariant is correct as written — do not flag it. Verify no machine directive (`@vitest-environment`, `@ts-*`) was deleted.
- Files 300 lines or fewer with 5 or fewer direct dependencies; trace/response shapes shared via `packages/contracts` (`@app/contracts`).
- A citation naming a clause (`decision N`, `dN`, `Appendix X`, `§N`) is opened and verified against the record before it is trusted — `bun run docs:links` resolves record identifiers only, never the clause labels inside them.
- Run the Quick review scans from `dars-pluggability` (domain leakage, vendor names, direct SQL) — each hit is a refactor or a recorded ADR exception.

## Posting

Finding mechanics — item IDs, posting format, anchoring, the stale pending-draft preflight, and the summary index — belong to `.agents/skills/thermos-with-comments/SKILL.md`. When that skill runs (thermos depth), it owns all posting; this skill's findings feed into it and follow its contract. Do not restate or re-implement posting rules here.

## Output

Report:

- Philosophy violations: which principle (cite the `docs/ARCHITECTURE.md` section), which file, and why.
- Guardrail violations: which rule, which file and line.
- Thermo findings (when code was touched): the itemized report posted via thermos-with-comments (A/B/C IDs), merged and prioritized.
- Coverage-claim gaps: the claim, the enumeration it rests on, and the member the list is missing.
- Prompt-only guarantees: the user-visible property, the prompt asking for it, and the deterministic backstop enforcing it or the risk recorded as accepted.
- Approval or rejection with justification.

Block the PR on any MUST or MUST NOT violation. Flag SHOULD violations for author response.
