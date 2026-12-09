export interface PnpmInvocation {
  kind: "native" | "js";
  command: string;
  prefixArgs: string[];
  version: string;
  source: string;
  repoRoot: string;
}
export interface PnpmEvidence {
  version: string;
  kind: string;
  source: string;
  platform: string;
  node: string;
}
export function resolvePnpmInvocation(options?: { repoRoot?: string }): PnpmInvocation;
export function assertPnpmLifecycle(repoRoot?: string): { expected: string; cli: string };
export function describePnpmForEvidence(invocation: PnpmInvocation): PnpmEvidence;
export function runPnpm(
  args: string[],
  options?: { cwd?: string; timeout?: number; repoRoot?: string; env?: NodeJS.ProcessEnv },
  redactions?: Array<[string, string]>,
): string;
export function spawnPnpm(
  args: string[],
  options?: { cwd?: string; timeout?: number; repoRoot?: string; env?: NodeJS.ProcessEnv },
): { status: number | null; output: string; invocation: PnpmEvidence };
export function resolveNpmInvocation(): { command: string; prefixArgs: string[] };
