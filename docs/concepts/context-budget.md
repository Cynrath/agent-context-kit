# Context Budget

`ackit pack` builds a deterministic, budgeted context pack.

## Build a pack and inspect what was excluded

Prerequisite: run from the repository root (or pass `--root <path>`). For a
task-scoped pack, the task must already exist (`ackit task create`); add
`--task <id>` to rank its declared scope and references first, and `--resume`
to embed the latest checkpoint resume section.

```bash
# Full JSON manifest, 20k estimated-token budget:
ackit pack --format json --manifest full --max-tokens 20000
# Task-aware variant (task must exist):
ackit pack --task TASK-0001 --format json --manifest full --max-tokens 20000 --resume
```

With `--format json` (the global `--json` flag also selects JSON), stdout is
the complete `ackit.pack.v0` document. Its top level carries `budget`
(`maxTokens`, `totalIncludedTokens`, and the estimator note), `profile`,
`contextSections`, `files`, and `manifest`. In `full` mode the manifest is
the exact contract: one entry per candidate with:

- `relativePath` — repository-relative path (or `(context)/…` for synthetic
  sections such as active tasks and the instruction-graph summary)
- `action` — `included`, `excluded`, `scrubbed`, or `context-section`
- `reason` — why the entry landed that way (see below)
- `estimatedTokens`, `sha256`, `bytes`

Read the exclusions directly from `reason`. Verified reason shapes:

- `budget exhausted (needs X, remaining Y)` — the candidate did not fit the
  remaining budget; X is its estimated size, Y the tokens left when it was
  considered. When the candidate contained machine-local paths, the reason
  appends `; N machine-local absolute path(s) scrubbed`.
- `potential secret detected (ACKIT001)` — secret-shaped content; excluded
  outright by the safety gate before scoring.
- `N machine-local absolute path(s) scrubbed; score NN` — recorded on the
  single `scrubbed` entry of a file that is included with local paths
  replaced. A scrubbed candidate that does not fit the budget keeps its
  single `budget exhausted` entry instead: scrubbing is moot when nothing
  is emitted, and every candidate has exactly one manifest entry.
- `score NN` — an included file and the ranking score that selected it.

```bash
# Bash + jq: list only the excluded files with their reasons
ackit pack --format json --manifest full --max-tokens 20000 \
  | jq -r '.manifest[] | select(.action == "excluded") | "\(.relativePath)\t\(.reason)"'
```

```powershell
# PowerShell equivalent
$pack = ackit pack --format json --manifest full --max-tokens 20000 | ConvertFrom-Json
$pack.manifest | Where-Object action -eq 'excluded' | Select-Object relativePath, reason
```

`--manifest compact` shrinks the JSON manifest to identity fields
(`relativePath`, `action`, `estimatedTokens`, `bytes`) plus a top-level
`digest` and per-action `counts` (`included`, `excluded`, `scrubbed`,
`contextSection`) — use it for a cheap overview, then re-run with
`--manifest full` to drill into reasons and hashes for specific paths.
Markdown output (the default) shows the same selections in human-readable
form but carries no machine-readable per-file reasons.

## Ranking signals (transparent weights)

```
explicit include glob      +100
git-changed file           +60
active-task reference      +50
instruction scope path     +40
import/reference proximity +30
README/architecture/docs   +20
type base                  md 10 · code 8 · config 6 · other 2
size penalty               −5 per 4KB, capped −40
archived task history      −60 (docs/tasks/archive/ only)
```

Ties break by ascending repo-relative path. No embeddings, no LLM ranking.

## Budget

Greedy fill over the ranked list; a candidate that does not fit is excluded
with `budget exhausted (needs X, remaining Y)`. Every manifest entry records
`{relativePath, action: included|excluded|scrubbed, reason, estimatedTokens,
sha256, bytes}` in full mode.

## Safety gates (before scoring)

1. Secret-shaped content → excluded outright (`ACKIT001/003` shapes).
   Candidates that parse as JSON containers also pass their decoded string
   keys and values through the same gate, so an assignment hidden inside an
   escaped JSON string value cannot bypass the gate behind the encoding.
2. Duplicate content-hash → excluded as duplicate of the higher-ranked twin.
3. Machine-local absolute paths are scrubbed (recorded on the file's single
   `scrubbed` manifest entry when it is included); the file remains included
   in scrubbed form.

Token counts are character-class **estimates** (~4 chars/token, CJK-corrected)
and are labeled as such in every artifact (`token counts are estimates` in
the budget block); a tokenizer adapter seam exists but no model access ever
happens.
