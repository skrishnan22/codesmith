import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../src/lib/config.js';
import { runJsPrecheck } from '../../src/lib/precheck.js';

describe('runJsPrecheck', () => {
  it('runs enabled JS/TS checks against touched JS/TS files and returns findings for failures', async () => {
    const commands: string[] = [];
    const findings = await runJsPrecheck({
      workspace: '/work/repo',
      files: ['src/a.ts', 'README.md'],
      config: DEFAULT_CONFIG,
      shell: async (command) => {
        commands.push(command);
        if (command.startsWith('pnpm exec eslint')) {
          return { stdout: '', stderr: 'no-unused-vars', exitCode: 1 };
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      },
    });

    expect(commands).toEqual([
      "pnpm exec eslint -- 'src/a.ts'",
      "pnpm exec prettier --check -- 'src/a.ts'",
      'pnpm exec tsc --noEmit',
    ]);
    expect(findings).toEqual([
      {
        target: { summaryOnly: true },
        severity: 'error',
        title: 'eslint failed',
        body: 'no-unused-vars',
        confidence: 1,
        evidence: "pnpm exec eslint -- 'src/a.ts'",
        lens: 'maintainability',
      },
    ]);
  });

  it('does not run project tools when no touched files are JS or TS', async () => {
    const commands: string[] = [];
    const findings = await runJsPrecheck({
      workspace: '/work/repo',
      files: ['README.md'],
      config: DEFAULT_CONFIG,
      shell: async (command) => {
        commands.push(command);
        return { stdout: '', stderr: '', exitCode: 0 };
      },
    });

    expect(commands).toEqual([]);
    expect(findings).toEqual([]);
  });

  it('honors disabled tool config', async () => {
    const commands: string[] = [];
    const config = {
      ...DEFAULT_CONFIG,
      review: {
        ...DEFAULT_CONFIG.review,
        precheck: {
          js: {
            eslint: false,
            prettier: false,
            tsc: true,
            semgrep: false,
          },
        },
      },
    };

    await runJsPrecheck({
      workspace: '/work/repo',
      files: ['src/a.ts'],
      config,
      shell: async (command) => {
        commands.push(command);
        return { stdout: '', stderr: '', exitCode: 0 };
      },
    });

    expect(commands).toEqual(['pnpm exec tsc --noEmit']);
  });
});
