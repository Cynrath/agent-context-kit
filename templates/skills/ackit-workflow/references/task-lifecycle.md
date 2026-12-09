# Task lifecycle

Statuses: `[ ]` pending · `[~]` active · `[x]` completed+verified · `[!]` blocked.

Exactly one `[~]` item at a time. Never mark `[x]` without command output as
evidence in Completion notes. Blocked items stay visible with their blocker;
they are never silently skipped.

Active work lives in `docs/tasks/active/`; completed work lives in
`docs/tasks/archive/` and is resolved by ID (`ackit task show <id>`,
`ackit task list --all`). Archived completed tasks are not open work.

Workflow tasks complete only through the composed gate (evidence complete,
required verdict `PASS`/`PASS_WITH_WARNINGS`, stage complete, no unresolved
`fail`, no blocking drift). `ackit task doctor` reports
`TASK-COMPLETED-IN-ACTIVE` for completed work left in `active/`; archive it
with `ackit task archive <id>` (bulk `ackit task archive --completed
[--dry-run]` moves completed-only).

Native GUI acceptance is proven through the real launch path only: the
production GUI-subsystem entrypoint, spawned exactly as the product spawns
it, with a visible window and applied state changes. Headless validators
(`ValidateOnly`, offscreen layout checks), mocked dialog handlers, console
hosts (`powershell.exe`/`cmd.exe`/`pwsh` showing a window for UI work), and
message boxes standing in for management screens are never acceptance proof.
A user-visible console flash or an event loop blocked by a modal dialog is a
defect, not a cosmetic issue; fix the launcher and lifecycle, not the test.
Record the exact launch command, subsystem, window behavior, and
responsive-during-modal evidence in Completion notes.
