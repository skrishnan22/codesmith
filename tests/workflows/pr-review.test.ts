import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../src/lib/config.js';
import {
  buildLensTaskPrompt,
  createCorrectnessReviewer,
  createDefaultPrReviewDeps,
  PrReviewInputSchema,
  runPrReview,
  runSingleLensReview,
} from '../../src/workflows/pr-review.js';
import type { AgentConfig, Finding } from '../../src/schemas.js';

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

const reviewInput = {
  eventName: 'pull_request',
  action: 'opened',
  mode: 'auto',
  repository: {
    owner: 'acme',
    repo: 'widgets',
    fullName: 'acme/widgets',
  },
  pullRequest: {
    number: 42,
    draft: false,
    merged: false,
    headSha: 'abc123',
    baseSha: 'def456',
    headRepo: 'acme/widgets',
    baseRepo: 'acme/widgets',
    authorAssociation: 'COLLABORATOR',
    userLogin: 'sara',
  },
  workspace: '/work/repo',
  actionPath: '/action/github-agent',
  configPath: '/work/repo/.github/agent.yml',
};

const finding: Finding = {
  target: { path: 'src/a.ts', line: 2, side: 'RIGHT' },
  severity: 'warning',
  title: 'Return value changed',
  body: 'Callers now receive 2 instead of 1.',
  confidence: 0.9,
  evidence: 'src/a.ts:2',
  lens: 'correctness',
};

const precheckFinding: Finding = {
  target: { path: 'src/a.ts', line: 2, side: 'RIGHT' },
  severity: 'error',
  title: 'TypeScript error',
  body: 'Type check failed for this line.',
  confidence: 1,
  evidence: 'tsc: src/a.ts:2',
  lens: 'correctness',
};

const securityFinding: Finding = {
  target: { summaryOnly: true, path: 'src/a.ts' },
  severity: 'warning',
  title: 'Missing authorization check',
  body: 'This path should verify the caller before returning data.',
  confidence: 0.88,
  evidence: 'src/a.ts references user data',
  lens: 'security',
};

const docsFinding: Finding = {
  target: { summaryOnly: true, path: 'README.md' },
  severity: 'info',
  title: 'README may need an update',
  body: 'The changed API behavior is documented in README.',
  confidence: 0.82,
  evidence: 'README.md mentions the old behavior',
  lens: 'docs',
};

describe('buildLensTaskPrompt', () => {
  it('gives the correctness lens full diff and repo-context impact sweep instructions', () => {
    const prompt = buildLensTaskPrompt({
      lens: 'correctness',
      diff: 'diff --git a/src/a.ts b/src/a.ts',
      focusAreas: ['changed return value'],
    });

    expect(prompt).toContain('Review this PR through the correctness lens');
    expect(prompt).toContain('Full PR diff');
    expect(prompt).toContain('read/grep/glob');
    expect(prompt).toContain('AGENT_WORKSPACE');
    expect(prompt).toContain('impact sweep');
    expect(prompt).toContain('changed return value');
  });
});

describe('runSingleLensReview', () => {
  it('skips review when the current patch ID matches previous summary state', async () => {
    const calls: string[] = [];
    const result = await runSingleLensReview({
      owner: 'acme',
      repo: 'widgets',
      pullNumber: 42,
      commitId: 'abc123',
      diff: sampleDiff,
      event: 'COMMENT',
      previousState: {
        patchId: 'same-patch',
        headSha: 'abc123',
        version: '0.1.0',
      },
      computePatchId: () => 'same-patch',
      reviewer: async () => {
        calls.push('reviewer');
        return [];
      },
      postReview: async () => {
        calls.push('postReview');
      },
    });

    expect(result).toEqual({ status: 'skipped', reason: 'identical-patch' });
    expect(calls).toEqual([]);
  });

  it('runs the correctness reviewer and posts findings with computed summary state', async () => {
    const prompts: string[] = [];
    const postInputs: unknown[] = [];

    const result = await runSingleLensReview({
      owner: 'acme',
      repo: 'widgets',
      pullNumber: 42,
      commitId: 'abc123',
      diff: sampleDiff,
      event: 'COMMENT',
      previousState: null,
      computePatchId: () => 'patch-123',
      reviewer: async (prompt) => {
        prompts.push(prompt);
        return [finding];
      },
      postReview: async (input) => {
        postInputs.push(input);
      },
    });

    expect(result).toEqual({ status: 'posted', findings: 1 });
    expect(prompts[0]).toContain('Review this PR through the correctness lens');
    expect(prompts[0]).toContain('Full PR diff');
    expect(postInputs).toHaveLength(1);
    expect(postInputs[0]).toMatchObject({
      owner: 'acme',
      repo: 'widgets',
      pullNumber: 42,
      commitId: 'abc123',
      event: 'COMMENT',
      summaryState: {
        patchId: 'patch-123',
        headSha: 'abc123',
        version: '0.1.0',
      },
      findings: [finding],
    });
  });

  it('filters low-confidence findings and caps posted findings', async () => {
    const lowConfidence: Finding = { ...finding, title: 'Weak finding', confidence: 0.2 };
    const secondFinding: Finding = { ...finding, title: 'Second finding', confidence: 0.95 };
    const postInputs: unknown[] = [];

    const result = await runSingleLensReview({
      owner: 'acme',
      repo: 'widgets',
      pullNumber: 42,
      commitId: 'abc123',
      diff: sampleDiff,
      event: 'COMMENT',
      previousState: null,
      minConfidence: 0.7,
      maxFindings: 1,
      reviewer: async () => [lowConfidence, finding, secondFinding],
      postReview: async (input) => {
        postInputs.push(input);
      },
    });

    expect(result).toEqual({ status: 'posted', findings: 1 });
    expect(postInputs[0]).toMatchObject({
      findings: [finding],
    });
  });
});

describe('PrReviewInputSchema', () => {
  it('validates dispatcher input for pull request review', () => {
    expect(PrReviewInputSchema.parse(reviewInput)).toEqual(reviewInput);
  });

  it('rejects missing PR numbers before GitHub work starts', () => {
    expect(() =>
      PrReviewInputSchema.parse({
        ...reviewInput,
        pullRequest: { ...reviewInput.pullRequest, number: null },
      }),
    ).toThrow();
  });
});

describe('runPrReview', () => {
  it('loads config, reads diff and previous state, then posts correctness findings', async () => {
    const calls: string[] = [];
    const postInputs: unknown[] = [];

    const result = await runPrReview(reviewInput, {
      loadConfig: async (workspace) => {
        calls.push(`loadConfig:${workspace}`);
        return { ...DEFAULT_CONFIG, review: { ...DEFAULT_CONFIG.review, lenses: ['correctness'], event: 'REQUEST_CHANGES' } };
      },
      getPullRequestDiff: async (input) => {
        calls.push(`diff:${input.owner}/${input.repo}#${input.pullNumber}`);
        return sampleDiff;
      },
      getPreviousSummaryState: async (input) => {
        calls.push(`state:${input.owner}/${input.repo}#${input.pullNumber}`);
        return null;
      },
      reviewCorrectness: async (prompt) => {
        calls.push(prompt.includes('Review this PR through the correctness lens') ? 'reviewer' : 'bad-prompt');
        return [finding];
      },
      runPrecheck: async () => {
        calls.push('precheck');
        return [precheckFinding];
      },
      postReview: async (input) => {
        postInputs.push(input);
      },
      computePatchId: () => 'patch-123',
    });

    expect(result).toEqual({ status: 'posted', findings: 2 });
    expect(calls).toEqual(['loadConfig:/work/repo', 'diff:acme/widgets#42', 'precheck', 'state:acme/widgets#42', 'reviewer']);
    expect(postInputs[0]).toMatchObject({
      owner: 'acme',
      repo: 'widgets',
      pullNumber: 42,
      commitId: 'abc123',
      event: 'REQUEST_CHANGES',
      findings: [precheckFinding, finding],
      summaryState: {
        patchId: 'patch-123',
        headSha: 'abc123',
        version: '0.1.0',
      },
    });
  });

  it('runs every enabled review lens and posts their findings together', async () => {
    const prompts: string[] = [];
    const postInputs: unknown[] = [];
    const config: AgentConfig = {
      ...DEFAULT_CONFIG,
      review: {
        ...DEFAULT_CONFIG.review,
        lenses: ['security', 'correctness', 'docs'],
        judge: { ...DEFAULT_CONFIG.review.judge, enabled: false },
      },
    };

    const result = await runPrReview(reviewInput, {
      loadConfig: async () => config,
      getPullRequestDiff: async () => sampleDiff,
      getPreviousSummaryState: async () => null,
      reviewLens: async (lens, prompt) => {
        prompts.push(`${lens}:${prompt.includes(`Review this PR through the ${lens} lens`)}`);
        if (lens === 'security') return [securityFinding];
        if (lens === 'docs') return [docsFinding];
        return [finding];
      },
      reviewCorrectness: async () => {
        throw new Error('reviewCorrectness should not be used when reviewLens is provided');
      },
      postReview: async (input) => {
        postInputs.push(input);
      },
    });

    expect(result).toEqual({ status: 'posted', findings: 3 });
    expect(prompts).toEqual(['security:true', 'correctness:true', 'docs:true']);
    expect(postInputs[0]).toMatchObject({
      findings: [securityFinding, finding, docsFinding],
    });
  });

  it('uses the judge pass when enabled before posting findings', async () => {
    const postInputs: unknown[] = [];
    const duplicateFinding: Finding = { ...finding };
    const config: AgentConfig = {
      ...DEFAULT_CONFIG,
      review: {
        ...DEFAULT_CONFIG.review,
        lenses: ['security', 'correctness'],
        judge: { ...DEFAULT_CONFIG.review.judge, enabled: true },
      },
    };

    const result = await runPrReview(reviewInput, {
      loadConfig: async () => config,
      getPullRequestDiff: async () => sampleDiff,
      getPreviousSummaryState: async () => null,
      reviewLens: async (lens) => (lens === 'security' ? [securityFinding] : [finding, duplicateFinding]),
      judgeFindings: async (input) => {
        expect(input.findings).toEqual([securityFinding, finding, duplicateFinding]);
        return [finding, duplicateFinding];
      },
      reviewCorrectness: async () => [],
      postReview: async (input) => {
        postInputs.push(input);
      },
    });

    expect(result).toEqual({ status: 'posted', findings: 1 });
    expect(postInputs[0]).toMatchObject({ findings: [finding] });
  });

  it('suppresses unjudged LLM findings when judge fails closed', async () => {
    const postInputs: unknown[] = [];
    const config: AgentConfig = {
      ...DEFAULT_CONFIG,
      review: {
        ...DEFAULT_CONFIG.review,
        lenses: ['correctness'],
        judge: { enabled: true, failOpen: false },
      },
    };

    const result = await runPrReview(reviewInput, {
      loadConfig: async () => config,
      getPullRequestDiff: async () => sampleDiff,
      getPreviousSummaryState: async () => null,
      reviewCorrectness: async () => [finding],
      judgeFindings: async () => {
        throw new Error('judge unavailable');
      },
      postReview: async (input) => {
        postInputs.push(input);
      },
    });

    expect(result).toEqual({ status: 'posted', findings: 0 });
    expect(postInputs[0]).toMatchObject({ findings: [] });
  });

  it('does not run project-tool precheck for untrusted PRs by default', async () => {
    const calls: string[] = [];

    const result = await runPrReview(
      {
        ...reviewInput,
        pullRequest: {
          ...reviewInput.pullRequest,
          headRepo: 'external/widgets',
          baseRepo: 'acme/widgets',
          authorAssociation: 'CONTRIBUTOR',
          userLogin: 'contributor',
        },
      },
      {
        loadConfig: async () => DEFAULT_CONFIG,
        hasModelCredentials: () => true,
        getPullRequestDiff: async () => sampleDiff,
        getPreviousSummaryState: async () => null,
        runPrecheck: async () => {
          calls.push('precheck');
          return [precheckFinding];
        },
        reviewCorrectness: async () => [],
        postReview: async () => {},
      },
    );

    expect(result).toEqual({ status: 'posted', findings: 0 });
    expect(calls).toEqual([]);
  });

  it('allows project-tool precheck for untrusted PRs only when explicitly configured', async () => {
    const calls: string[] = [];
    const config: AgentConfig = {
      ...DEFAULT_CONFIG,
      trust: { ...DEFAULT_CONFIG.trust, runProjectToolsForUntrusted: true },
    };

    const result = await runPrReview(
      {
        ...reviewInput,
        pullRequest: {
          ...reviewInput.pullRequest,
          headRepo: 'external/widgets',
          baseRepo: 'acme/widgets',
          authorAssociation: 'CONTRIBUTOR',
          userLogin: 'contributor',
        },
      },
      {
        loadConfig: async () => config,
        hasModelCredentials: () => true,
        getPullRequestDiff: async () => sampleDiff,
        getPreviousSummaryState: async () => null,
        runPrecheck: async (input) => {
          calls.push(`${input.workspace}:${input.files.join(',')}:${input.trustedSource}`);
          return [precheckFinding];
        },
        reviewCorrectness: async () => [],
        postReview: async () => {},
      },
    );

    expect(result).toEqual({ status: 'posted', findings: 1 });
    expect(calls).toEqual(['/work/repo:src/a.ts:false']);
  });

  it('skips before diff retrieval when review is disabled', async () => {
    const disabledConfig: AgentConfig = {
      ...DEFAULT_CONFIG,
      review: { ...DEFAULT_CONFIG.review, enabled: false },
    };
    const calls: string[] = [];

    const result = await runPrReview(reviewInput, {
      loadConfig: async () => disabledConfig,
      getPullRequestDiff: async () => {
        calls.push('diff');
        return sampleDiff;
      },
      getPreviousSummaryState: async () => null,
      reviewCorrectness: async () => [],
      postReview: async () => {},
    });

    expect(result).toEqual({ status: 'skipped', reason: 'review-disabled' });
    expect(calls).toEqual([]);
  });

  it('skips draft PRs before loading config or fetching diff', async () => {
    const calls: string[] = [];

    const result = await runPrReview(
      {
        ...reviewInput,
        pullRequest: { ...reviewInput.pullRequest, draft: true },
      },
      {
        loadConfig: async () => {
          calls.push('config');
          return DEFAULT_CONFIG;
        },
        getPullRequestDiff: async () => {
          calls.push('diff');
          return sampleDiff;
        },
        getPreviousSummaryState: async () => null,
        reviewCorrectness: async () => [],
        postReview: async () => {},
      },
    );

    expect(result).toEqual({ status: 'skipped', reason: 'draft-pr' });
    expect(calls).toEqual([]);
  });

  it('skips when every changed file is excluded by config paths', async () => {
    const distOnlyDiff = `diff --git a/dist/app.js b/dist/app.js
index 1111111..2222222 100644
--- a/dist/app.js
+++ b/dist/app.js
@@ -1 +1 @@
-console.log(1)
+console.log(2)
`;
    const calls: string[] = [];

    const result = await runPrReview(reviewInput, {
      loadConfig: async () => DEFAULT_CONFIG,
      getPullRequestDiff: async () => {
        calls.push('diff');
        return distOnlyDiff;
      },
      getPreviousSummaryState: async () => {
        calls.push('state');
        return null;
      },
      reviewCorrectness: async () => {
        calls.push('reviewer');
        return [];
      },
      postReview: async () => {
        calls.push('postReview');
      },
    });

    expect(result).toEqual({ status: 'skipped', reason: 'excluded-paths-only' });
    expect(calls).toEqual(['diff']);
  });

  it('skips when no changed file matches configured include paths', async () => {
    const docsOnlyDiff = `diff --git a/docs/readme.md b/docs/readme.md
index 1111111..2222222 100644
--- a/docs/readme.md
+++ b/docs/readme.md
@@ -1 +1 @@
-old
+new
`;
    const scopedConfig: AgentConfig = {
      ...DEFAULT_CONFIG,
      review: {
        ...DEFAULT_CONFIG.review,
        paths: {
          include: ['src/**'],
          exclude: [],
        },
      },
    };
    const calls: string[] = [];

    const result = await runPrReview(reviewInput, {
      loadConfig: async () => scopedConfig,
      getPullRequestDiff: async () => {
        calls.push('diff');
        return docsOnlyDiff;
      },
      getPreviousSummaryState: async () => {
        calls.push('state');
        return null;
      },
      reviewCorrectness: async () => {
        calls.push('reviewer');
        return [];
      },
      postReview: async () => {
        calls.push('postReview');
      },
    });

    expect(result).toEqual({ status: 'skipped', reason: 'no-included-paths' });
    expect(calls).toEqual(['diff']);
  });

  it('skips untrusted fork PRs before diff retrieval when model credentials are missing', async () => {
    const calls: string[] = [];

    const result = await runPrReview(
      {
        ...reviewInput,
        pullRequest: {
          ...reviewInput.pullRequest,
          headRepo: 'external/widgets',
          baseRepo: 'acme/widgets',
          authorAssociation: 'CONTRIBUTOR',
          userLogin: 'contributor',
        },
      },
      {
        loadConfig: async () => DEFAULT_CONFIG,
        hasModelCredentials: () => false,
        getPullRequestDiff: async () => {
          calls.push('diff');
          return sampleDiff;
        },
        getPreviousSummaryState: async () => null,
        reviewCorrectness: async () => [],
        postReview: async () => {},
      },
    );

    expect(result).toEqual({ status: 'skipped', reason: 'missing-llm-credentials' });
    expect(calls).toEqual([]);
  });

  it('runs end to end with the default GitHub dependency adapter', async () => {
    const calls: Array<{ method: string; input: unknown }> = [];
    const github = {
      pulls: {
        get: async (input: unknown) => {
          calls.push({ method: 'pulls.get', input });
          return { data: sampleDiff };
        },
        createReview: async (input: unknown) => {
          calls.push({ method: 'pulls.createReview', input });
        },
      },
      issues: {
        listComments: async (input: unknown) => {
          calls.push({ method: 'issues.listComments', input });
          return { data: [] };
        },
        updateComment: async (input: unknown) => {
          calls.push({ method: 'issues.updateComment', input });
        },
        createComment: async (input: unknown) => {
          calls.push({ method: 'issues.createComment', input });
        },
      },
    };

    const result = await runPrReview(reviewInput, {
      ...createDefaultPrReviewDeps({
        github,
        reviewCorrectness: async () => [finding],
      }),
      computePatchId: () => 'patch-123',
    });

    expect(result).toEqual({ status: 'posted', findings: 1 });
    expect(calls.map((call) => call.method)).toEqual([
      'pulls.get',
      'issues.listComments',
      'pulls.createReview',
      'issues.listComments',
      'issues.createComment',
    ]);
    expect(calls[2]?.input).toMatchObject({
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
    });
    expect(calls[4]?.input).toMatchObject({
      owner: 'acme',
      repo: 'widgets',
      issue_number: 42,
    });
  });
});

describe('createCorrectnessReviewer', () => {
  it('prompts for structured findings and validates them with Zod', async () => {
    const calls: Array<{ prompt: string; options: unknown }> = [];
    const reviewer = createCorrectnessReviewer(
      {
        prompt: async (prompt: string, options: unknown) => {
          calls.push({ prompt, options });
          return { data: { findings: [finding] } };
        },
      },
      { model: 'opencode/zai-org/glm-4.6' },
    );

    await expect(reviewer('review prompt')).resolves.toEqual([finding]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.prompt).toContain('review prompt');
    expect(calls[0]?.options).toMatchObject({ model: 'opencode/zai-org/glm-4.6' });
  });

  it('rejects invalid model findings before posting', async () => {
    const reviewer = createCorrectnessReviewer({
      prompt: async () => ({ data: { findings: [{ ...finding, confidence: 2 }] } }),
    });

    await expect(reviewer('review prompt')).rejects.toThrow();
  });
});
