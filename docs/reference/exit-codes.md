# Exit Codes

Frozen taxonomy for every `ackit` command (ADR-0007). The global CLI options
(`--root`, `--config`, `--json`, `--quiet`, `--no-color`, `--verbose`,
`--debug`, `--strict`) apply before every subcommand and do not change this
taxonomy:

| Code | Meaning |
|---|---|
| `0` | success / threshold passed |
| `1` | findings exceeded the configured CI threshold (or new findings vs baseline) |
| `2` | invalid CLI usage or invalid config/policy |
| `3` | environment/repository error (e.g., root unresolvable) |
| `4` | security boundary violation blocked (root escape, overwrite refusal, ownership conflict, non-loopback bind) |
| `5` | internal unexpected failure |

Notes:

- Report-only commands exit 0 even when checks fail: `scan` without
  `--ci`, `doctor` without `--ci` (gate with `doctor --ci` or
  `sync --check`), and `drift check` without `--ci`. Failures remain
  visible in human output and in `ok:false` JSON bodies.
- `task doctor` uses 1 to surface integrity problems; gate failures inside
  `task complete` are usage errors (2) unless overridden with `--force`,
  which still prints a warning banner and records it in JSON output.
- Machine-readable stdout stays pure in JSON/SARIF modes; diagnostics are
  stderr-only with sanitized text.
