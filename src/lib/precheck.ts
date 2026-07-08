import type { AgentConfig, Finding } from '../schemas.js';

type ShellResult = {
  stdout: string;
  stderr: string;
  exitCode: number;
};

type Shell = (command: string, options: { cwd: string }) => Promise<ShellResult>;

type RunJsPrecheckInput = {
  workspace: string;
  files: string[];
  config: AgentConfig;
  shell: Shell;
};

type Check = {
  name: 'eslint' | 'prettier' | 'tsc' | 'semgrep';
  command: string;
  lens: Finding['lens'];
};

const JS_TS_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx']);

export async function runJsPrecheck(input: RunJsPrecheckInput): Promise<Finding[]> {
  const files = input.files.filter(isJsOrTsFile);
  if (files.length === 0) return [];

  const checks = buildChecks(files, input.config);
  const findings: Finding[] = [];

  for (const check of checks) {
    const result = await input.shell(check.command, { cwd: input.workspace });
    if (result.exitCode === 0) continue;

    findings.push({
      target: { summaryOnly: true },
      severity: 'error',
      title: `${check.name} failed`,
      body: formatToolOutput(result),
      confidence: 1,
      evidence: check.command,
      lens: check.lens,
    });
  }

  return findings;
}

function buildChecks(files: string[], config: AgentConfig): Check[] {
  const checks: Check[] = [];
  const quotedFiles = files.map(quoteShellArg).join(' ');

  if (config.review.precheck.js.eslint) {
    checks.push({
      name: 'eslint',
      command: `pnpm exec eslint -- ${quotedFiles}`,
      lens: 'maintainability',
    });
  }

  if (config.review.precheck.js.prettier) {
    checks.push({
      name: 'prettier',
      command: `pnpm exec prettier --check -- ${quotedFiles}`,
      lens: 'maintainability',
    });
  }

  if (config.review.precheck.js.tsc && files.some((file) => file.endsWith('.ts') || file.endsWith('.tsx'))) {
    checks.push({
      name: 'tsc',
      command: 'pnpm exec tsc --noEmit',
      lens: 'correctness',
    });
  }

  if (config.review.precheck.js.semgrep) {
    checks.push({
      name: 'semgrep',
      command: `pnpm exec semgrep --config auto -- ${quotedFiles}`,
      lens: 'security',
    });
  }

  return checks;
}

function isJsOrTsFile(path: string): boolean {
  for (const extension of JS_TS_EXTENSIONS) {
    if (path.endsWith(extension)) return true;
  }
  return false;
}

function quoteShellArg(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function formatToolOutput(result: ShellResult): string {
  const output = `${result.stderr}\n${result.stdout}`.trim();
  return output || `Command exited with status ${result.exitCode}.`;
}
