import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseUnifiedDiff } from '../../src/lib/diff.js';
import { postReview, readAgentConfig } from '../../src/lib/tools.js';
import type { Finding } from '../../src/schemas.js';

const sampleDiff = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 export function a() {
-  return 1
+  return 2
 }
+export const b = 3
`;

const docsDiff = `diff --git a/README.md b/README.md
index 1111111..2222222 100644
--- a/README.md
+++ b/README.md
@@ -1,3 +1,3 @@
 # Widgets
-The API returns one widget.
+The API returns two widgets.
 Use it carefully.
`;

describe('postReview', () => {
  it('posts valid inline findings and downgrades invalid targets to summary-only', async () => {
    const calls: Array<{ name: string; payload: unknown }> = [];
    const github = {
      async createReview(payload: unknown) {
        calls.push({ name: 'createReview', payload });
      },
      async upsertSummaryComment(payload: unknown) {
        calls.push({ name: 'upsertSummaryComment', payload });
      },
    };

    const validFinding: Finding = {
      target: { path: 'src/a.ts', line: 2, side: 'RIGHT' },
      severity: 'warning',
      title: 'Return value changed',
      body: 'Caller behavior changes from 1 to 2.',
      confidence: 0.9,
      evidence: 'src/a.ts:2',
      lens: 'correctness',
    };
    const invalidFinding: Finding = {
      target: { path: 'src/a.ts', line: 99, side: 'RIGHT' },
      severity: 'warning',
      title: 'Unplaceable',
      body: 'This line is not in the diff.',
      confidence: 0.8,
      evidence: 'src/a.ts:99',
      lens: 'correctness',
    };

    await postReview({
      github,
      owner: 'acme',
      repo: 'widgets',
      pullNumber: 42,
      commitId: 'abc123',
      event: 'COMMENT',
      parsedDiff: parseUnifiedDiff(sampleDiff),
      findings: [validFinding, invalidFinding],
      summaryState: { patchId: 'patch-1', headSha: 'abc123', version: '0.1.0' },
    });

    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      name: 'createReview',
      payload: {
        owner: 'acme',
        repo: 'widgets',
        pull_number: 42,
        commit_id: 'abc123',
        event: 'COMMENT',
        comments: [
          {
            path: 'src/a.ts',
            line: 2,
            side: 'RIGHT',
          },
        ],
      },
    });
    expect(JSON.stringify(calls[0]?.payload)).toContain('<!-- github-agent:v1:hash=');
    expect(calls[1]).toMatchObject({
      name: 'upsertSummaryComment',
      payload: {
        owner: 'acme',
        repo: 'widgets',
        issue_number: 42,
      },
    });
    const summaryPayload = calls[1]?.payload as { body: string };
    expect(summaryPayload.body).toContain('Unplaceable');
    expect(summaryPayload.body).toContain('"patchId":"patch-1"');
  });

  it('renders docs suggestions as GitHub suggestion blocks on valid changed doc lines', async () => {
    const calls: Array<{ name: string; payload: unknown }> = [];
    const github = {
      async createReview(payload: unknown) {
        calls.push({ name: 'createReview', payload });
      },
      async upsertSummaryComment(payload: unknown) {
        calls.push({ name: 'upsertSummaryComment', payload });
      },
    };

    await postReview({
      github,
      owner: 'acme',
      repo: 'widgets',
      pullNumber: 42,
      commitId: 'abc123',
      event: 'COMMENT',
      parsedDiff: parseUnifiedDiff(docsDiff),
      findings: [
        {
          target: { path: 'README.md', line: 2, side: 'RIGHT' },
          severity: 'suggestion',
          title: 'Update widget count',
          body: 'The README should reflect the new return behavior.',
          confidence: 0.9,
          evidence: 'README.md:2',
          lens: 'docs',
          suggestion: 'The API returns two widgets by default.',
        },
      ],
      summaryState: { patchId: 'patch-1', headSha: 'abc123', version: '0.1.0' },
    });

    const reviewPayload = calls[0]?.payload as { comments: Array<{ body: string }> };
    expect(reviewPayload.comments[0]?.body).toContain('```suggestion');
    expect(reviewPayload.comments[0]?.body).toContain('The API returns two widgets by default.');
  });
});

describe('readAgentConfig', () => {
  it('loads .github/agent.yml from a workspace and merges defaults', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'github-agent-config-'));
    await writeFile(join(workspace, '.placeholder'), '');
    await import('node:fs/promises').then(({ mkdir }) => mkdir(join(workspace, '.github')));
    await writeFile(
      join(workspace, '.github/agent.yml'),
      `
review:
  maxComments: 7
  lenses: [correctness, docs]
`,
    );

    const config = await readAgentConfig(workspace);

    expect(config.review.maxComments).toBe(7);
    expect(config.review.lenses).toEqual(['correctness', 'docs']);
    expect(config.review.precheck.js.prettier).toBe(true);
  });
});
