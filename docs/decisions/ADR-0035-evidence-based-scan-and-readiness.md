# ADR-0035: Evidence-based scanner gates and Readiness

Status: Accepted · Date: 2026-11-27

## Context

The scanner includes both suppressed findings and their inline audit advisories
in its public finding array. Terminal totals currently make these entries look
active. The inline matcher expands a marker to two lines, then checks both
the current and previous line again. It can therefore suppress a finding two
lines away. Any marker-like string can act as a directive. Readiness invents
file names, line numbers and context penalties, and may score an incomplete scan
as if every input had been collected successfully.

## Decision

Preserve the finding schema, original redacted evidence and fingerprint,
and legacy aggregate JSON totals. Derive three classifications from existing
fields across renderers and consumers. Active findings participate in severity
gates and actionable baseline deltas. Suppressed originals remain in reports
and baseline history. Applied inline advisories remain separately visible.
A policy rule override for ACKIT099 deliberately includes advisories in the
severity gate under the effective policy threshold. Malformed, unknown and
unused directives have separate diagnostics and never grant suppression.
Policy cannot suppress or disable the audit rule.

Inline suppression uses exact catalog IDs, a supported source comment,
a written reason, and the marker's physical line or the line immediately
following it. Commas separate IDs. Reasons are used for validation and are
never emitted verbatim. Plain data, quoted strings, fenced samples and
unrecognized markers cannot grant suppression. Existing directives accepted
by the wider historical matcher may need to move or add a reason. Examples
of supported comment syntax belong in the rule reference.

Use the existing lockfile-pinned MIT js-tokens package for JavaScript-family
lexical tokens. Its regex and template handling prevents an ad hoc scanner
from misclassifying later valid comments. This adds a direct dependency
on the already resolved version without an install script or subprocess.

Readiness deductions use actual rule category and severity, accepted
instruction graph relationships and diagnostics, and measured pack decisions.
Normal scope or budget saturation does not establish a defect. Deduplicate
related evidence and preserve stable relative references. CLI surfaces use
the same input collector and reuse the configured scan result when available.
An unavailable required input fails the configured gate using an existing
non-success exit class. A report-only scan can emit an explicit diagnostic.

Add an SDK `inspectRepository` projection for the VS Code extension and
other configured consumers. It returns the complete scan, the three finding
groups and the corresponding Readiness report when available. Keep the
existing `scanRepository` and `scoreRepository` signatures and defaults.

## Security and rollback

Test suppression with synthetic credential shapes and assert redaction across
outputs. Do not change policy thresholds, broad exclusions or release
artifacts. Invalidate cached scan findings affected by matcher semantics.
A forward fix or rollback of the focused commit restores prior behavior,
with changed advisory and readiness semantics documented for maintainers.
