---
name: to-tickets
description: Break a plan, spec, or the current conversation into a set of tracer-bullet tickets, each declaring its blocking edges, published to the configured tracker — edges as text in one file per ticket locally, or native blocking links on a real tracker.
disable-model-invocation: true
source: https://github.com/mattpocock/skills/blob/main/skills/engineering/to-tickets/SKILL.md
synced: 2026-08-29
modified: true
---

# To Tickets

Break a plan, spec, or conversation into a set of **tickets** — tracer-bullet vertical slices, each declaring the tickets that **block** it.

The project issue tracker is configured per-project. Publish tickets to the configured tracker (defaults to `.scratch/<feature-slug>/issues/` as local files if no tracker is set up). Apply the `ready-for-agent` triage label.

## Process

### 1. Gather context

Work from whatever is already in the conversation context. If the user passes a reference (a spec path, an issue number or URL) as an argument, fetch it and read its full body and comments.

### 2. Explore the codebase (optional)

If you have not already explored the codebase, do so to understand the current state of the code. Ticket titles and descriptions should use the project's domain glossary vocabulary, and respect ADRs in the area you're touching.

Look for opportunities to prefactor the code to make the implementation easier. "Make the change easy, then make the easy change."

### 3. Draft vertical slices

Break the work into **tracer bullet** tickets.

<vertical-slice-rules>

- Each slice cuts a narrow but COMPLETE path through every layer (schema, API, UI, tests) — vertical, NOT a horizontal slice of one layer
- A completed slice is demoable or verifiable on its own
- Each slice is sized to fit in a single fresh context window
- Any prefactoring should be done first

</vertical-slice-rules>

Give each ticket its **blocking edges** — the other tickets that must complete before it can start. A ticket with no blockers can start immediately.

**Wide refactors are the exception to vertical slicing.** A **wide refactor** is one mechanical change — rename a column, retype a shared symbol — whose **blast radius** fans across the whole codebase, so a single edit breaks thousands of call sites at once and no vertical slice can land green. Don't force it into a tracer bullet; sequence it as **expand–contract**. First expand: add the new form beside the old so nothing breaks. Then migrate the call sites over in batches sized by blast radius (per package, per directory), each batch its own ticket blocked by the expand, keeping CI green batch to batch because the old form still exists. Finally contract: delete the old form once no caller remains, in a ticket blocked by every migrate batch. When even the batches can't stay green alone, keep the sequence but let them share an integration branch that all block a final integrate-and-verify ticket — green is promised only there.

### 4. Quiz the user

Present the proposed breakdown as a numbered list. For each ticket, show:

- **Title**: short descriptive name
- **Blocked by**: which other tickets (if any) must complete first
- **What it delivers**: the end-to-end behaviour this ticket makes work

Ask the user:

- Does the granularity feel right? (too coarse / too fine)
- Are the blocking edges correct — does each ticket only depend on tickets that genuinely gate it?
- Should any tickets be merged or split further?

Iterate until the user approves the breakdown.

### 5. Publish the tickets to the configured tracker

Publish the approved tickets. **How** depends on the project's issue tracker — the tickets are the same either way, only the shape of the blocking edges changes:

- **Local files** → write one file per ticket under `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01` in dependency order (blockers first). Each file's "Blocked by" lists the numbers/titles it depends on. Use the per-ticket file template below — one ticket per file, never a single combined file.
- **A real issue tracker (GitHub, Linear, …)** → publish one issue per ticket in dependency order (blockers first) so each ticket's blocking edges can reference real identifiers. Use the platform's native blocking / sub-issue relationship where it has one; otherwise set each ticket's "Blocked by" to the blocking issues. Apply the `ready-for-agent` triage label unless instructed otherwise — the tickets are agent-grabbable by construction. When publishing ≥ 3 linked tickets with no existing parent issue, also create and link a **master tracking ticket** per `.agents/skills/manager/MASTER-TICKET.md`.

#### Type labels

Every ticket published to an issue tracker carries **exactly one** type label, and the tracker must never hold an issue without one:

- **`bug`** — the current state is wrong: a false claim, a check that stays green when it should redden, a flaky or broken path, a defect QA found.
- **`enhancement`** — the current state is right and the work improves it: a refactor, a doc or gate sharpening, hardening, tooling, a verification round filed with no known defect.
- **`feature`** — a capability that does not exist yet: a new stage, route, screen, dataset, or policy the product gains.

The distinction is **what the ticket asserts about today**, not how large the change is, and not the channel it arrived by: a one-line false statement is a `bug`, a quarter of new pipeline is a `feature`, and a review finding takes the label of what it asserts — a defect is a `bug`, a suggestion is an `enhancement`.

Work that only re-verifies or hardens what already exists is an `enhancement`: a verification round filed with no known defect asserts verification, not a defect, so labelling it `bug` would assert a defect that has not been found. A defect the round later establishes is filed as its own new `bug` ticket — the round is not relabelled, because it asserted verification, not a defect.

An issue arriving without one is classified at intake, by the same rule, before any dispatch — the same duty the manager's intake owns for a card with no Status.

#### Model routing labels

Apply a **model routing label** to every published ticket so downstream agents (see `.agents/skills/manager/SKILL.md`) dispatch the right implementation model. The label states a _requirement_ (`model:high` is a floor — do not downgrade), not a cost ceiling:

- **`model:high`** — an acceptance criterion whose failure would be silent on a medium tier: a check the implementation can nominally "pass" while missing the point (e.g. a validator that must reject adversarial input, a trap question that must stay unguessable, an audit against a known-good sample).
- **`model:plus-human`** — an acceptance criterion requires **owner verification or human review/curation**. Code alone never closes the ticket.
- **No label** — default tier: medium/cheap-tier model acceptable.

These heuristics are template-generic. Project-specific routing rules live in project-owned surfaces — this fork's `manager` skill dispatch decision (reached from `AGENTS.md` § Ticket model routing) — and are applied on top of the heuristics above.

Work the **frontier**: any ticket whose blockers are all done. For a purely linear chain that means top to bottom.

Do NOT close or modify any parent issue.

<local-ticket-template>

# <NN> — <Ticket title>

**What to build:** the end-to-end behaviour this ticket makes work, from the user's perspective — not a layer-by-layer implementation list.

**Blocked by:** the numbers/titles of the tickets that gate this one, or "None — can start immediately".

**Status:** ready-for-agent

- [ ] Acceptance criterion 1
- [ ] Acceptance criterion 2

</local-ticket-template>

<issue-template>

## Parent

A reference to the parent issue on the tracker (if the source was an existing issue, otherwise omit this section).

## What to build

The end-to-end behaviour this ticket makes work, from the user's perspective — not layer-by-layer implementation.

## Acceptance criteria

- [ ] Criterion 1
- [ ] Criterion 2

## Blocked by

- A reference to each blocking ticket, or "None — can start immediately".

</issue-template>

In either form, avoid specific file paths or code snippets — they go stale fast. Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it and note briefly that it came from a prototype. Trim to the decision-rich parts — not a working demo, just the important bits.

### 6. Card every ticket you filed

When the tickets went to a real tracker, publishing them (step 5) is not done until each one's card carries a state: the board is what answers "where is this ticket?", the issue what answers "what is this ticket?" (`manager` skill, § Project board — the ticket state surface; it is canonical for the states, the transition rules, and the board API mechanics this step uses).

**Set the card Status of each ticket you filed in step 5 to `Ready`** — the state the `Backlog → Ready` rule moves a ticket to once triage settles it as dispatchable.

**Resolve the item before creating one.** An item whose Status is unset belongs to no column, so a column-based read cannot find the ticket — a filing puts a ticket in the repo, not in a column. Add an item only when the ticket has none: the step is a Status **set** on the item the ticket already has, never a second add. Read the field's option ids and each item's id fresh at use time, per that section's mechanics.

A ticket filed outside this skill — a review round's defect ticket, a finding the QA role opens, the owner's own filing — arrives the same way, and the manager cards it: the manager owns every board move and no role subagent touches the board (`manager` skill, § Project board — the ticket state surface).

**Completion criterion:** every ticket filed in step 5 appears in a **complete** read (`gh project item-list <number> --owner <owner> --format json --limit <n>`, per that section's Board API mechanics — a fresh filing is appended last, so a truncated read hides the ticket it is meant to confirm) with its Status set.
