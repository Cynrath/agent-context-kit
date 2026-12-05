import { getPackageIdentity } from "../../shared/version.js";
import { groupScanFindings } from "../scanner/classify-findings.js";
import { type Finding, SEVERITY_ORDER } from "../scanner/types.js";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Markdown summary report (REQ-SCAN-007). */
export function renderMarkdownReport(
  findings: readonly Finding[],
  meta: { filesScanned: number; policyDigest?: string | undefined },
): string {
  const identity = getPackageIdentity();
  const { active, suppressed, audit } = groupScanFindings(findings);
  const lines: string[] = [
    "# ACKit Scan Report",
    "",
    `Tool: ackit ${identity.version} · Files: ${meta.filesScanned} · Active: ${active.length} · Suppressed: ${suppressed.length} · Suppression audit: ${audit.length}`,
    `Policy digest: \`${meta.policyDigest ?? "n/a"}\``,
    "",
    "## Active findings",
    "",
    "| Severity | Count |",
    "|---|---|",
  ];
  for (const severity of SEVERITY_ORDER) {
    const count = active.filter((finding) => finding.severity === severity).length;
    lines.push(`| ${severity} | ${count} |`);
  }
  for (const severity of [...SEVERITY_ORDER].reverse()) {
    const group = active.filter((finding) => finding.severity === severity);
    if (group.length === 0) continue;
    lines.push("", `### ${severity.toUpperCase()}`, "");
    for (const finding of group) {
      lines.push(
        `- **${finding.ruleId}** \`${finding.relativePath}:${finding.line}:${finding.column}\` — ${finding.message}`,
        finding.evidence.length > 0 ? `  - evidence: \`${finding.evidence}\`` : "",
      );
    }
  }
  for (const [label, group] of [
    ["Suppressed originals", suppressed],
    ["Suppression audit", audit],
  ] as const) {
    if (group.length === 0) continue;
    lines.push("", `## ${label}`, "");
    for (const finding of group) {
      lines.push(
        `- **${finding.ruleId}** (${finding.severity}) \`${finding.relativePath}:${finding.line}:${finding.column}\` — ${finding.message}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Self-contained HTML report (REQ-RPT-002): inline styles only, no external
 * URLs/assets, all dynamic text HTML-escaped (terminal + injection safety).
 */
export function renderHtmlReport(
  findings: readonly Finding[],
  meta: { filesScanned: number; policyDigest?: string | undefined },
): string {
  const identity = getPackageIdentity();
  const { active, suppressed, audit } = groupScanFindings(findings);
  const reports = [
    ["Active findings", active],
    ["Suppressed originals", suppressed],
    ["Suppression audit", audit],
  ] as const;
  const tables = reports
    .map(([label, entries]) => {
      if (entries.length === 0) return "";
      const rows = entries
        .map(
          (finding) =>
            `<tr class="sev-${escapeHtml(finding.severity)}"><td>${escapeHtml(finding.severity)}</td><td>${escapeHtml(finding.ruleId)}</td><td><code>${escapeHtml(finding.relativePath)}:${finding.line}</code></td><td>${escapeHtml(finding.message)}</td></tr>`,
        )
        .join("\n");
      return `<table>
<caption>${label}</caption>
<thead><tr><th scope="col">Severity</th><th scope="col">Rule</th><th scope="col">Location</th><th scope="col">Message</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ACKit Scan Report</title>
<style>
body{font-family:system-ui,sans-serif;margin:2rem;color:#111}
table{border-collapse:collapse;width:100%;margin-block:1.5rem}
caption{text-align:left;font-weight:600;margin-block-end:.4rem}
td,th{border:1px solid #ddd;padding:.4rem .6rem;text-align:left;overflow-wrap:anywhere}
.sev-critical td:first-child,.sev-high td:first-child{color:#b00;font-weight:600}
</style>
</head>
<body>
<h1>ACKit Scan Report</h1>
<p>ackit ${escapeHtml(identity.version)} · files: ${meta.filesScanned} · active: ${active.length} · suppressed: ${suppressed.length} · suppression audit: ${audit.length} · policy digest: <code>${escapeHtml(meta.policyDigest ?? "n/a")}</code></p>
${tables}
</body>
</html>
`;
}
