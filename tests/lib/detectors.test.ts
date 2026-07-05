import { describe, expect, it } from 'vitest';
import { isDraftPR, isGeneratedOnly, isOversizedPR, isPathExcluded, isTrustedSource } from '../../src/lib/detectors.js';

const basePr = {
  head: { repo: { full_name: 'acme/widgets' } },
  base: { repo: { full_name: 'acme/widgets' } },
  author_association: 'COLLABORATOR',
  user: { login: 'sara' },
};

describe('isTrustedSource', () => {
  it('trusts same-repo collaborator PRs', () => {
    expect(isTrustedSource(basePr, { allowedBots: [] })).toBe(true);
  });

  it('does not trust fork PRs', () => {
    expect(
      isTrustedSource(
        {
          ...basePr,
          head: { repo: { full_name: 'external/widgets' } },
        },
        { allowedBots: [] },
      ),
    ).toBe(false);
  });

  it('does not trust first-time contributors on same-repo branches', () => {
    expect(isTrustedSource({ ...basePr, author_association: 'FIRST_TIME_CONTRIBUTOR' }, { allowedBots: [] })).toBe(
      false,
    );
  });

  it('does not trust bots unless explicitly allowlisted', () => {
    const dependabotPr = { ...basePr, user: { login: 'dependabot[bot]' } };

    expect(isTrustedSource(dependabotPr, { allowedBots: [] })).toBe(false);
    expect(isTrustedSource(dependabotPr, { allowedBots: ['dependabot[bot]'] })).toBe(true);
  });
});

describe('skip-condition detectors', () => {
  it('detects draft PRs', () => {
    expect(isDraftPR({ draft: true })).toBe(true);
    expect(isDraftPR({ draft: false })).toBe(false);
  });

  it('detects generated-only file changes', () => {
    expect(
      isGeneratedOnly([
        { path: 'dist/app.js', generated: true },
        { path: 'src/generated/types.ts', generated: true },
      ]),
    ).toBe(true);

    expect(
      isGeneratedOnly([
        { path: 'dist/app.js', generated: true },
        { path: 'src/app.ts', generated: false },
      ]),
    ).toBe(false);
  });

  it('detects oversized PRs when loc or file thresholds are exceeded', () => {
    expect(isOversizedPR({ changedLoc: 801, changedFiles: 2 }, { loc: 800, files: 30 })).toBe(true);
    expect(isOversizedPR({ changedLoc: 10, changedFiles: 31 }, { loc: 800, files: 30 })).toBe(true);
    expect(isOversizedPR({ changedLoc: 800, changedFiles: 30 }, { loc: 800, files: 30 })).toBe(false);
  });

  it('detects path exclusions with simple glob patterns', () => {
    expect(isPathExcluded('dist/app.js', ['dist/**', 'vendor/**', '**/*.snap'])).toBe(true);
    expect(isPathExcluded('src/button.test.snap', ['dist/**', 'vendor/**', '**/*.snap'])).toBe(true);
    expect(isPathExcluded('src/app.ts', ['dist/**', 'vendor/**', '**/*.snap'])).toBe(false);
  });
});
