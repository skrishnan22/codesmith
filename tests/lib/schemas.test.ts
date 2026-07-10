import { describe, expect, it } from 'vitest';
import { FindingSchema } from '../../src/schemas.js';

describe('FindingSchema', () => {
  it('rejects findings without evidence', () => {
    expect(() =>
      FindingSchema.parse({
        target: { path: 'src/a.ts', line: 1, side: 'RIGHT' },
        severity: 'warning',
        title: 'Issue',
        body: 'Body',
        confidence: 0.9,
        lens: 'correctness',
      }),
    ).toThrow();
  });

  it('rejects inline findings without a side', () => {
    expect(() =>
      FindingSchema.parse({
        target: { path: 'src/a.ts', line: 1 },
        severity: 'warning',
        title: 'Issue',
        body: 'Body',
        confidence: 0.9,
        evidence: 'src/a.ts:1',
        lens: 'correctness',
      }),
    ).toThrow();
  });

  it('accepts valid summary-only findings', () => {
    expect(
      FindingSchema.safeParse({
        target: { summaryOnly: true, path: 'src/a.ts' },
        severity: 'info',
        title: 'Docs may be stale',
        body: 'The public option changed but README was not updated.',
        confidence: 0.8,
        evidence: 'README.md mentions the old option',
        lens: 'docs',
      }).success,
    ).toBe(true);
  });
});
