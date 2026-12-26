# Agent Skills

ACKit treats the open Agent Skills standard as first-class product surface
(ADR-0010, REQ-SKILL-001..006).

## Layout

```
.agents/skills/<name>/
  SKILL.md          # YAML frontmatter: name (kebab, == dirname), description
  references/*.md   # progressive disclosure targets
  scripts/*         # DETECTED, never executed
  assets/*
```

## Validation tiers

- **strict** (blocks `skills validate` exit 1): missing/invalid frontmatter,
  name/dir mismatch, non-kebab names, duplicates across the tree, broken or
  out-of-root references.
- **warning** (reported, still exit 1 with findings): long descriptions,
  oversized SKILL.md token estimates, external URLs, reference chains deeper
  than 3.

## Ownership

`.ackit/skills.lock.json` records ACKit-owned skills with version + sha256 +
repo-relative file list. New locks also store a checksum for each managed file. `ackit skills install` is idempotent:

| Target state | Result |
|---|---|
| missing | installed |
| matches builtin | up-to-date (zero diff) |
| differs, untracked | **refused** (third-party) — exit 4 |
| owned + locally modified | conflict unless `--force` |
| owned + unchanged | updated |

References and assets participate in the same comparison as SKILL.md.
If a legacy lock cannot prove ownership of changed bytes, review the conflict.
Missing files can be restored. Extra user files are preserved. Files retired
from a template remain on disk for manual review.

Start with `ackit-workflow`. It includes a Markdown checklist and delegates
only when the task needs the matching specialist. The text is readable
without running a service. Automated gates require the corresponding tools.

Four built-ins ship from `templates/skills/`: ackit-workflow,
ackit-scan-and-fix, ackit-context-optimization, ackit-policy-authoring.
