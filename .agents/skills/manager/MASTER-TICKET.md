# Master ticket

A **master ticket** is the single control point for a multi-ticket initiative (≥ 3 linked tickets or a phased plan) so the owner and agents can track order, dependencies, and completion from one issue. Skip it for standalone tickets or when a parent spec/tracking issue already exists.

## Create and link (when required)

1. **Publish child tickets first** in dependency order (`to-tickets` skill) so blocking edges cite real issue numbers.
2. **Create the master issue** via `gh api repos/{owner}/{repo}/issues --input <json>` carrying: goal/baseline, phase-ordered checklist (`- [ ] #<n> — <title>` with priority, size, routing labels, and blockers), dispatch/coordination notes, and exit criteria. Apply exactly one type label (`enhancement` or `feature`) plus `ready-for-agent`.
3. **Link every child bidirectionally**:
   - Attach each child as a native GitHub sub-issue: `gh api -X POST repos/{owner}/{repo}/issues/<master>/sub_issues --input <json>` with `{"sub_issue_id": <child-database-id>}`.
   - Prepend `## Parent\n\n- #<master> — <master title>` to each child body via `gh api -X PATCH repos/{owner}/{repo}/issues/<child> --input <json>` (never `gh issue edit --field body=…`).
4. **Card on the project board** (`Ready`, matching the highest priority of its children) and confirm with a complete board read (`items | length == totalCount`).

**Completion criterion:** the master exists with its full checklist, every child is linked as a native sub-issue with `## Parent`, and the complete board read shows the master carded in `Ready`.

## Work from a master ticket

1. **Resolve the frontier.** Read the master's checklist, native sub-issues, and each child's `## Blocked by` section; select unchecked children whose blockers are all closed/verified, ordered by phase and priority.
2. **Respect routing and concurrency.** Escalate `model:plus-human` children to the owner instead of dispatching them. Dispatch at most **two live subagents** across the whole tree (Concurrency cap in `SKILL.md`) and queue remaining frontier tickets. Move the master card to `In progress` once the first child is dispatched.
3. **Keep child PRs scoped.** Each child PR closes only its own child issue (or uses `Refs #<child>` when a QA verdict is owed) and references the master plainly without a closing keyword (`pr-creation` skill § Closing keywords).
4. **Sync progress as each child settles.** Once a child is `Done` (merged, and QA-verified where owed), tick its checkbox on the master via `gh api -X PATCH repos/{owner}/{repo}/issues/<master> --input <json>`, then re-evaluate the newly unblocked frontier.
5. **Close only on exit criteria.** Keep the master open while any child or exit criterion remains unchecked. Once every child is `Done` and all exit criteria are verified, post a concise completion summary on the master, close it, and move its card to `Done`.
