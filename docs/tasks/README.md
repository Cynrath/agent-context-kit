# Task record namespaces

The current TypeScript task store reads `docs/tasks/active/` and, with `--all`,
`docs/tasks/archive/`. Those two directories share one live ID namespace. Create
new records with the repository-built CLI; `task doctor` validates their IDs,
dependencies and single-active state.

On 2026-12-22 the maintainer directed a cleanup (check first, then archive):
the legacy root-level `TASK-*.md` / `PROJECT-CONTROL-*.md` files (earlier
implementation and migration history, separate ID namespace) were **removed
from the working tree** — they remain recoverable from git history before
this change. They were not moved into `archive/` because their numeric IDs
collide with the current store's namespace. Remaining unfinished tasks were
likewise archived uncompleted on the same date; each carries an
"Archive closure (2026-12-22)" note saying so.

Completed current tasks are archived after their literal acceptance
criteria and completion evidence pass. Historical blocked records retain the
unperformed/superseded acceptance items they describe; a later successful release
does not retroactively complete them.
