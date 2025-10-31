---
agent: build
description: Implement an approved OpenSpec change and keep tasks in sync.
---
<!-- OPENSPEC:START -->
**Guardrails**
- Favor straightforward, minimal implementations first and add complexity only when it is requested or clearly required.
- Keep changes tightly scoped to the requested outcome.
- Refer to `openspec/AGENTS.md` (located inside the `openspec/` directory—run `ls openspec` or `openspec update` if you don't see it) if you need additional OpenSpec conventions or clarifications.

**Steps**
Track these steps through bd so status, owners, and blockers stay accurate.
1. Read `changes/<id>/proposal.md` and `design.md` (if present) to understand scope and acceptance criteria.
2. Find the parent bd epic for this change (search for title "Implement <change-id>"). If it doesn't exist yet, create it now: `bd create "Implement <change-id>" -t epic -p 1 --json`, then break spec deltas into child tasks with `--deps discovered-from:<epic-bd-id>`.
3. Review the bd task list (child issues of the parent epic), clarify dependencies and blockers, and ensure each item has a concrete outcome before starting execution.
4. Complete tasks sequentially, updating bd issue statuses with notes, links, and progress as work advances.
5. Surface blockers or questions in bd comments so stakeholders see them immediately.
6. Close or hand off every bd task before marking the parent epic complete, and summarize validation or follow-up actions.

**Reference**
- Find parent epic: `bd list --json | jq '.[] | select(.title | contains("Implement"))'` or search bd issues for "Implement <change-id>".
- Claim work: `bd update <issue-id> --status in_progress --json` to reflect ownership and timing.
- Create new tasks during implementation: `bd create "Task name" -t task -p 1 --deps discovered-from:<epic-bd-id> --json`.
- Cross-check `openspec show <id> --json --deltas-only` when you need additional proposal context while implementing.
<!-- OPENSPEC:END -->
