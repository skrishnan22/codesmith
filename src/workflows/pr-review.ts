import { defineAgent, defineWorkflow } from '@flue/runtime';
import { local } from '@flue/runtime/node';
import { Octokit } from '@octokit/rest';
import * as v from 'valibot';
import { z } from 'zod';
import { computePatchId as defaultComputePatchId, parseUnifiedDiff, type ParsedDiff } from '../lib/diff.js';
import { isDraftPR, isPathExcluded, isTrustedSource, matchesPathPattern } from '../lib/detectors.js';
import {
  createGitHubReviewAdapter,
  fetchPullRequestDiff,
  getPreviousSummaryStateFromGitHub,
} from '../lib/github.js';
import type { SummaryState } from '../lib/state.js';
import { runJsPrecheck } from '../lib/precheck.js';
import { postReview as postReviewTool, readAgentConfig } from '../lib/tools.js';
import { FindingSchema, type AgentConfig, type Finding, type ReviewLens } from '../schemas.js';

const agent = defineAgent(() => ({
  model: process.env.AGENT_MODEL ?? 'opencode/moonshotai/kimi-k2',
  sandbox: local({ cwd: process.env.AGENT_WORKSPACE ?? process.cwd() }),
}));

const FluePrReviewInputSchema = v.object({
  eventName: v.string(),
  action: v.nullable(v.string()),
  mode: v.picklist(['auto', 'review', 'learn', 'docs']),
  repository: v.object({
    owner: v.string(),
    repo: v.string(),
    fullName: v.string(),
  }),
  pullRequest: v.object({
    number: v.pipe(v.number(), v.integer(), v.minValue(1)),
    draft: v.boolean(),
    merged: v.boolean(),
    headSha: v.string(),
    baseSha: v.nullable(v.string()),
    headRepo: v.nullable(v.string()),
    baseRepo: v.nullable(v.string()),
    authorAssociation: v.nullable(v.string()),
    userLogin: v.nullable(v.string()),
  }),
  workspace: v.string(),
  actionPath: v.string(),
  configPath: v.string(),
});

const FluePrReviewOutputSchema = v.union([
  v.object({
    status: v.literal('posted'),
    findings: v.number(),
  }),
  v.object({
    status: v.literal('skipped'),
    reason: v.string(),
  }),
]);

export default defineWorkflow({
  agent,
  input: FluePrReviewInputSchema,
  output: FluePrReviewOutputSchema,
  async run({ input, harness }) {
    const session = await harness.session();
    const github = new Octokit({ auth: process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN });

    return await runPrReview(input, {
      ...createDefaultPrReviewDeps({
        github,
        reviewLens: createLensReviewer(session),
        judgeFindings: createJudgeReviewer(session),
      }),
      runPrecheck: (precheckInput) =>
        runJsPrecheck({
          ...precheckInput,
          shell: (command, options) => harness.shell(command, options),
        }),
      hasModelCredentials: () => Boolean(process.env.OPENCODE_API_KEY),
    });
  },
});

export function buildLensTaskPrompt(input: { lens: ReviewLens; diff: string; focusAreas: string[] }): string {
  return [
    `Review this PR through the ${input.lens} lens.`,
    '',
    'You have the Full PR diff below and read/grep/glob tool access rooted at AGENT_WORKSPACE.',
    'Do an impact sweep before emitting non-trivial findings: identify changed symbols, grep for callers/tests/docs/config, read the smallest relevant files, and cite impacted paths in evidence.',
    '',
    'Focus areas:',
    ...input.focusAreas.map((focus) => `- ${focus}`),
    '',
    'Full PR diff:',
    input.diff,
  ].join('\n');
}

type ReviewEvent = 'COMMENT' | 'REQUEST_CHANGES';

type SingleLensReviewInput = {
  owner: string;
  repo: string;
  pullNumber: number;
  commitId: string;
  diff: string;
  event: ReviewEvent;
  previousState: SummaryState | null;
  precheckFindings?: Finding[];
  judge?: {
    enabled: boolean;
    failOpen: boolean;
    model: string;
    run: (input: { findings: Finding[]; diff: string; model: string }) => Promise<Finding[]>;
  };
  minConfidence?: number;
  maxFindings?: number;
  computePatchId?: (diff: string) => string;
  reviewer: (prompt: string) => Promise<Finding[]>;
  lens?: ReviewLens;
  postReview: (input: {
    owner: string;
    repo: string;
    pullNumber: number;
    commitId: string;
    event: ReviewEvent;
    parsedDiff: ParsedDiff;
    findings: Finding[];
    summaryState: SummaryState;
  }) => Promise<void>;
};

type SingleLensReviewResult =
  | { status: 'skipped'; reason: 'identical-patch' }
  | { status: 'posted'; findings: number };

export const PrReviewInputSchema = z.object({
  eventName: z.string(),
  action: z.string().nullable(),
  mode: z.enum(['auto', 'review', 'learn', 'docs']),
  repository: z.object({
    owner: z.string().min(1),
    repo: z.string().min(1),
    fullName: z.string().min(1),
  }),
  pullRequest: z.object({
    number: z.number().int().min(1),
    draft: z.boolean(),
    merged: z.boolean(),
    headSha: z.string().min(1),
    baseSha: z.string().nullable(),
    headRepo: z.string().nullable(),
    baseRepo: z.string().nullable(),
    authorAssociation: z.string().nullable(),
    userLogin: z.string().nullable(),
  }),
  workspace: z.string().min(1),
  actionPath: z.string().min(1),
  configPath: z.string().min(1),
});

export type PrReviewInput = z.infer<typeof PrReviewInputSchema>;

type PullRequestRef = {
  owner: string;
  repo: string;
  pullNumber: number;
};

type PrReviewDeps = {
  loadConfig: (workspace: string) => Promise<AgentConfig>;
  getPullRequestDiff: (input: PullRequestRef) => Promise<string>;
  getPreviousSummaryState: (input: PullRequestRef) => Promise<SummaryState | null>;
  runPrecheck?: (input: {
    workspace: string;
    files: string[];
    config: AgentConfig;
    trustedSource: boolean;
  }) => Promise<Finding[]>;
  reviewCorrectness: (prompt: string) => Promise<Finding[]>;
  reviewLens?: (lens: ReviewLens, prompt: string, model: string) => Promise<Finding[]>;
  judgeFindings?: (input: { findings: Finding[]; diff: string; model: string }) => Promise<Finding[]>;
  postReview: SingleLensReviewInput['postReview'];
  computePatchId?: (diff: string) => string;
  hasModelCredentials?: () => boolean;
};

type PrReviewResult =
  | SingleLensReviewResult
  | {
      status: 'skipped';
      reason:
        | 'draft-pr'
        | 'review-disabled'
        | 'correctness-lens-disabled'
        | 'missing-llm-credentials'
        | 'excluded-paths-only'
        | 'no-included-paths';
    };

type DefaultPrReviewDepsOptions = {
  github: Parameters<typeof fetchPullRequestDiff>[0] & Parameters<typeof createGitHubReviewAdapter>[0];
} & (
  | {
      reviewLens: (lens: ReviewLens, prompt: string, model: string) => Promise<Finding[]>;
      reviewCorrectness?: never;
      judgeFindings?: (input: { findings: Finding[]; diff: string; model: string }) => Promise<Finding[]>;
    }
  | {
      reviewCorrectness: (prompt: string) => Promise<Finding[]>;
      reviewLens?: never;
      judgeFindings?: (input: { findings: Finding[]; diff: string; model: string }) => Promise<Finding[]>;
    }
);

type PromptSession = {
  prompt(
    prompt: string,
    options: { result: typeof CorrectnessReviewResultSchema; model?: string },
  ): Promise<{ data: { findings: unknown[] } }>;
};

const CorrectnessReviewResultSchema = v.object({
  findings: v.array(v.unknown()),
});

export async function runSingleLensReview(input: SingleLensReviewInput): Promise<SingleLensReviewResult> {
  const computePatchId = input.computePatchId ?? defaultComputePatchId;
  const patchId = computePatchId(input.diff);

  if (input.previousState?.patchId === patchId) {
    return { status: 'skipped', reason: 'identical-patch' };
  }

  const parsedDiff = parseUnifiedDiff(input.diff);
  const lens = input.lens ?? 'correctness';
  const prompt = buildLensTaskPrompt({
    lens,
    diff: input.diff,
    focusAreas: focusAreasForLens(lens),
  });
  const precheckFindings = input.precheckFindings ?? [];
  const lensFindings = await input.reviewer(prompt);
  const judgedLensFindings = await judgeLensFindings(lensFindings, {
    diff: input.diff,
    ...(input.judge ? { judge: input.judge } : {}),
  });
  const findings = selectPostableFindings(
    dedupeFindings([...precheckFindings, ...judgedLensFindings]),
    {
      minConfidence: input.minConfidence ?? 0,
      maxFindings: input.maxFindings ?? Number.POSITIVE_INFINITY,
    },
  );
  const summaryState: SummaryState = {
    patchId,
    headSha: input.commitId,
    version: '0.1.0',
  };

  await input.postReview({
    owner: input.owner,
    repo: input.repo,
    pullNumber: input.pullNumber,
    commitId: input.commitId,
    event: input.event,
    parsedDiff,
    findings,
    summaryState,
  });

  return { status: 'posted', findings: findings.length };
}

async function runReviewLenses(input: {
  lenses: ReviewLens[];
  diff: string;
  models: Record<ReviewLens, string>;
  concurrency: number;
  reviewLens: (lens: ReviewLens, prompt: string, model: string) => Promise<Finding[]>;
}): Promise<Finding[]> {
  const results = await mapWithConcurrency(input.lenses, input.concurrency, async (lens) => {
      const prompt = buildLensTaskPrompt({
        lens,
        diff: input.diff,
        focusAreas: focusAreasForLens(lens),
      });
      return await input.reviewLens(lens, prompt, input.models[lens]);
    });

  return results.flat();
}

export async function runPrReview(rawInput: unknown, deps: PrReviewDeps): Promise<PrReviewResult> {
  const input = PrReviewInputSchema.parse(rawInput);

  if (isDraftPR(input.pullRequest)) {
    return { status: 'skipped', reason: 'draft-pr' };
  }

  const config = await deps.loadConfig(input.workspace);

  if (!config.review.enabled) {
    return { status: 'skipped', reason: 'review-disabled' };
  }

  if (config.review.lenses.length === 0) {
    return { status: 'skipped', reason: 'correctness-lens-disabled' };
  }

  const trustedSource = isTrustedSource(
    {
      head: { repo: { full_name: input.pullRequest.headRepo } },
      base: { repo: { full_name: input.pullRequest.baseRepo } },
      author_association: input.pullRequest.authorAssociation,
      user: { login: input.pullRequest.userLogin },
    },
    { allowedBots: config.trust.allowedBots },
  );

  if (!trustedSource && deps.hasModelCredentials?.() === false) {
    return { status: 'skipped', reason: 'missing-llm-credentials' };
  }

  const pullRequest = {
    owner: input.repository.owner,
    repo: input.repository.repo,
    pullNumber: input.pullRequest.number,
  };
  const diff = await deps.getPullRequestDiff(pullRequest);
  const parsedDiff = parseUnifiedDiff(diff);

  if (
    parsedDiff.files.length > 0 &&
    parsedDiff.files.every((file) => isPathExcluded(file.path, config.review.paths.exclude))
  ) {
    return { status: 'skipped', reason: 'excluded-paths-only' };
  }

  if (
    parsedDiff.files.length > 0 &&
    parsedDiff.files.every((file) => !config.review.paths.include.some((pattern) => matchesPathPattern(file.path, pattern)))
  ) {
    return { status: 'skipped', reason: 'no-included-paths' };
  }

  const files = parsedDiff.files.map((file) => file.path);
  const shouldRunPrecheck = trustedSource || config.trust.runProjectToolsForUntrusted;
  const precheckFindings =
    shouldRunPrecheck && deps.runPrecheck
      ? await deps.runPrecheck({
          workspace: input.workspace,
          files,
          config,
          trustedSource,
        })
      : [];
  const previousState = await deps.getPreviousSummaryState(pullRequest);

  const reviewLens =
    deps.reviewLens ??
    (async (lens: ReviewLens, prompt: string) => {
      if (lens === 'correctness') return await deps.reviewCorrectness(prompt);
      return [];
    });

  return await runSingleLensReview({
    owner: input.repository.owner,
    repo: input.repository.repo,
    pullNumber: input.pullRequest.number,
    commitId: input.pullRequest.headSha,
    diff,
    event: config.review.event,
    previousState,
    precheckFindings,
    judge: {
      enabled: config.review.judge.enabled,
      failOpen: config.review.judge.failOpen,
      run: deps.judgeFindings ?? (async ({ findings }) => findings),
      model: config.model.judge,
    },
    minConfidence: config.review.minConfidence,
    maxFindings: config.review.maxComments,
    ...(deps.computePatchId ? { computePatchId: deps.computePatchId } : {}),
    reviewer: async () =>
      runReviewLenses({
        lenses: config.review.lenses,
        diff,
        models: config.model.perLens,
        concurrency: config.review.maxConcurrentLensTasks,
        reviewLens,
      }),
    postReview: deps.postReview,
  });
}

export function createDefaultPrReviewDeps(options: DefaultPrReviewDepsOptions): Omit<PrReviewDeps, 'computePatchId'> {
  const reviewAdapter = createGitHubReviewAdapter(options.github);
  const reviewLens =
    typeof options.reviewLens === 'function'
      ? options.reviewLens
      : async (lens: ReviewLens, prompt: string) => (lens === 'correctness' ? await options.reviewCorrectness(prompt) : []);

  return {
    loadConfig: readAgentConfig,
    getPullRequestDiff: (input) => fetchPullRequestDiff(options.github, input),
    getPreviousSummaryState: (input) => getPreviousSummaryStateFromGitHub(options.github, input),
    reviewCorrectness: (prompt) => reviewLens('correctness', prompt, ''),
    reviewLens,
    ...(options.judgeFindings ? { judgeFindings: options.judgeFindings } : {}),
    postReview: (input) => postReviewTool({ ...input, github: reviewAdapter }),
  };
}

export function createCorrectnessReviewer(
  session: PromptSession,
  options: { model?: string } = {},
): (prompt: string) => Promise<Finding[]> {
  const reviewLens = createLensReviewer(session, options);
  return (prompt) => reviewLens('correctness', prompt);
}

export function createLensReviewer(
  session: PromptSession,
  options: { model?: string; perLensModel?: Partial<Record<ReviewLens, string>> } = {},
): (lens: ReviewLens, prompt: string) => Promise<Finding[]> {
  return async (lens, prompt) => {
    const model = options.perLensModel?.[lens] ?? options.model;
    const response = await session.prompt(prompt, {
      result: CorrectnessReviewResultSchema,
      ...(model ? { model } : {}),
    });

    return response.data.findings.map((finding) => FindingSchema.parse(finding));
  };
}

export function createJudgeReviewer(
  session: PromptSession,
): (input: { findings: Finding[]; diff: string; model: string }) => Promise<Finding[]> {
  return async (input) => {
    const response = await session.prompt(buildJudgePrompt(input), {
      result: CorrectnessReviewResultSchema,
      model: input.model,
    });

    return response.data.findings.map((finding) => FindingSchema.parse(finding));
  };
}

function selectPostableFindings(
  findings: Finding[],
  options: { minConfidence: number; maxFindings: number },
): Finding[] {
  return findings.filter((finding) => finding.confidence >= options.minConfidence).slice(0, options.maxFindings);
}

async function judgeLensFindings(
  findings: Finding[],
  options: {
    diff: string;
    judge?: {
      enabled: boolean;
      failOpen: boolean;
      model: string;
      run: (input: { findings: Finding[]; diff: string; model: string }) => Promise<Finding[]>;
    };
  },
): Promise<Finding[]> {
  if (!options.judge?.enabled || findings.length === 0) return findings;

  try {
    return await options.judge.run({ findings, diff: options.diff, model: options.judge.model });
  } catch (error) {
    if (options.judge.failOpen) return findings;
    return [];
  }
}

function dedupeFindings(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  const deduped: Finding[] = [];

  for (const finding of findings) {
    const key = findingKey(finding);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(finding);
  }

  return deduped;
}

function findingKey(finding: Finding): string {
  return JSON.stringify({
    target: finding.target,
    title: finding.title,
    body: finding.body,
    lens: finding.lens,
  });
}

function focusAreasForLens(lens: ReviewLens): string[] {
  switch (lens) {
    case 'security':
      return ['authorization and authentication', 'secret exposure', 'unsafe inputs'];
    case 'correctness':
      return ['correctness defects', 'caller impact', 'related tests'];
    case 'maintainability':
      return ['local conventions', 'ownership boundaries', 'unnecessary complexity'];
    case 'tests':
      return ['missing regression coverage', 'test reliability', 'changed behavior without assertions'];
    case 'docs':
      return ['documentation drift', 'README/API examples', 'configuration references'];
  }
}

async function mapWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  mapper: (value: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(concurrency, 1), values.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < values.length) {
        const index = nextIndex;
        nextIndex += 1;
        const value = values[index];
        if (value === undefined) continue;
        results[index] = await mapper(value);
      }
    }),
  );

  return results;
}

function buildJudgePrompt(input: { findings: Finding[]; diff: string }): string {
  return [
    'Judge these PR review findings before posting.',
    '',
    'Return only findings that are specific, grounded in the diff or cited evidence, non-duplicative, and worth posting.',
    'Drop weak, speculative, stylistic, or duplicate findings. Keep deterministic tool findings only when evidence is clear.',
    '',
    'Findings JSON:',
    JSON.stringify(input.findings, null, 2),
    '',
    'Full PR diff:',
    input.diff,
  ].join('\n');
}
