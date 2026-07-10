import { describe, expect, it } from 'vitest';
import {
  createGitHubReviewAdapter,
  fetchPullRequestDiff,
  fingerprintComment,
  getPreviousSummaryStateFromGitHub,
  parseGitHubUrl,
} from '../../src/lib/github.js';

describe('fingerprintComment', () => {
  it('generates deterministic fingerprint markers from review content', () => {
    const input = {
      path: 'src/a.ts',
      line: 10,
      side: 'RIGHT' as const,
      lens: 'correctness',
      body: 'This can throw when value is null.',
    };

    expect(fingerprintComment(input)).toBe(fingerprintComment(input));
    expect(fingerprintComment(input)).toMatch(/^<!-- github-agent:v1:hash=[a-f0-9]{64} -->$/);
  });

  it('changes the fingerprint when the target changes', () => {
    const base = {
      path: 'src/a.ts',
      line: 10,
      side: 'RIGHT' as const,
      lens: 'correctness',
      body: 'This can throw when value is null.',
    };

    expect(fingerprintComment(base)).not.toBe(fingerprintComment({ ...base, line: 11 }));
  });
});

describe('parseGitHubUrl', () => {
  it('parses repository, pull request, and issue URLs', () => {
    expect(parseGitHubUrl('https://github.com/acme/widgets/pull/42')).toEqual({
      owner: 'acme',
      repo: 'widgets',
      type: 'pull',
      number: 42,
    });

    expect(parseGitHubUrl('https://github.com/acme/widgets/issues/7')).toEqual({
      owner: 'acme',
      repo: 'widgets',
      type: 'issues',
      number: 7,
    });
  });

  it('rejects non-GitHub URLs', () => {
    expect(() => parseGitHubUrl('https://example.com/acme/widgets/pull/42')).toThrow(/github url/i);
  });
});

describe('fetchPullRequestDiff', () => {
  it('requests the pull request diff media type', async () => {
    const calls: unknown[] = [];
    const diff = await fetchPullRequestDiff(
      {
        pulls: {
          get: async (input: unknown) => {
            calls.push(input);
            return { data: 'diff --git a/src/a.ts b/src/a.ts' };
          },
        },
      },
      { owner: 'acme', repo: 'widgets', pullNumber: 42 },
    );

    expect(diff).toBe('diff --git a/src/a.ts b/src/a.ts');
    expect(calls).toEqual([
      {
        owner: 'acme',
        repo: 'widgets',
        pull_number: 42,
        mediaType: { format: 'diff' },
      },
    ]);
  });
});

describe('getPreviousSummaryStateFromGitHub', () => {
  it('returns the first valid github-agent summary state', async () => {
    const state = await getPreviousSummaryStateFromGitHub(
      {
        issues: {
          listComments: async () => ({
            data: [
              { body: 'human comment' },
              {
                body: '<!-- github-agent:v1:summary\n{"patchId":"patch-123","headSha":"abc123","version":"0.1.0"}\n-->',
              },
            ],
          }),
        },
      },
      { owner: 'acme', repo: 'widgets', pullNumber: 42 },
    );

    expect(state).toEqual({ patchId: 'patch-123', headSha: 'abc123', version: '0.1.0' });
  });
});

describe('createGitHubReviewAdapter', () => {
  it('creates reviews and updates an existing sticky summary comment', async () => {
    const calls: Array<{ method: string; input: unknown }> = [];
    const adapter = createGitHubReviewAdapter({
      pulls: {
        createReview: async (input: unknown) => {
          calls.push({ method: 'pulls.createReview', input });
        },
      },
      issues: {
        listComments: async (input: unknown) => {
          calls.push({ method: 'issues.listComments', input });
          return {
            data: [
              { id: 10, body: 'human comment' },
              { id: 11, body: '<!-- github-agent:v1:summary\n{"patchId":"old","headSha":"old","version":"0.1.0"}\n-->' },
            ],
          };
        },
        updateComment: async (input: unknown) => {
          calls.push({ method: 'issues.updateComment', input });
        },
        createComment: async (input: unknown) => {
          calls.push({ method: 'issues.createComment', input });
        },
      },
    });

    await adapter.createReview({
      owner: 'acme',
      repo: 'widgets',
      pull_number: 42,
      commit_id: 'abc123',
      event: 'COMMENT',
      body: 'body',
      comments: [],
    });
    await adapter.upsertSummaryComment({
      owner: 'acme',
      repo: 'widgets',
      issue_number: 42,
      body: 'new summary',
    });

    expect(calls).toEqual([
      {
        method: 'pulls.createReview',
        input: {
          owner: 'acme',
          repo: 'widgets',
          pull_number: 42,
          commit_id: 'abc123',
          event: 'COMMENT',
          body: 'body',
          comments: [],
        },
      },
      {
        method: 'issues.listComments',
        input: { owner: 'acme', repo: 'widgets', issue_number: 42, per_page: 100 },
      },
      {
        method: 'issues.updateComment',
        input: { owner: 'acme', repo: 'widgets', comment_id: 11, body: 'new summary' },
      },
    ]);
  });
});
