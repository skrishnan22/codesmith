import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ParsedDiff } from './diff.js';
import { fingerprintComment } from './github.js';
import { loadConfigFromString } from './config.js';
import { renderSummaryState, type SummaryState } from './state.js';
import type { AgentConfig, Finding } from '../schemas.js';

type GitHubReviewAdapter = {
  createReview(payload: CreateReviewPayload): Promise<void>;
  upsertSummaryComment(payload: UpsertSummaryPayload): Promise<void>;
};

type CreateReviewPayload = {
  owner: string;
  repo: string;
  pull_number: number;
  commit_id: string;
  event: 'COMMENT' | 'REQUEST_CHANGES';
  body: string;
  comments: ReviewCommentPayload[];
};

type ReviewCommentPayload = {
  path: string;
  line: number;
  side: 'LEFT' | 'RIGHT';
  start_line?: number;
  start_side?: 'LEFT' | 'RIGHT';
  body: string;
};

type UpsertSummaryPayload = {
  owner: string;
  repo: string;
  issue_number: number;
  body: string;
};

type PostReviewInput = {
  github: GitHubReviewAdapter;
  owner: string;
  repo: string;
  pullNumber: number;
  commitId: string;
  event: 'COMMENT' | 'REQUEST_CHANGES';
  parsedDiff: ParsedDiff;
  findings: Finding[];
  summaryState: SummaryState;
};

export async function readAgentConfig(workspace: string): Promise<AgentConfig> {
  const configPath = join(workspace, '.github', 'agent.yml');

  try {
    return loadConfigFromString(await readFile(configPath, 'utf8'));
  } catch (error) {
    if (isNotFoundError(error)) return loadConfigFromString('');
    throw error;
  }
}

export async function postReview(input: PostReviewInput): Promise<void> {
  const inlineComments: ReviewCommentPayload[] = [];
  const summaryFindings: Finding[] = [];

  for (const finding of input.findings) {
    if ('summaryOnly' in finding.target || !isValidInlineTarget(input.parsedDiff, finding.target)) {
      summaryFindings.push(finding);
      continue;
    }

    inlineComments.push({
      path: finding.target.path,
      line: finding.target.line,
      side: finding.target.side,
      ...(finding.target.startLine ? { start_line: finding.target.startLine } : {}),
      ...(finding.target.startSide ? { start_side: finding.target.startSide } : {}),
      body: `${fingerprintComment({
        path: finding.target.path,
        line: finding.target.line,
        side: finding.target.side,
        lens: finding.lens,
        body: finding.body,
      })}\n\n${formatFindingBody(finding)}`,
    });
  }

  await input.github.createReview({
    owner: input.owner,
    repo: input.repo,
    pull_number: input.pullNumber,
    commit_id: input.commitId,
    event: input.event,
    body: renderReviewBody(input.findings),
    comments: inlineComments,
  });

  await input.github.upsertSummaryComment({
    owner: input.owner,
    repo: input.repo,
    issue_number: input.pullNumber,
    body: renderSummaryComment(input.findings, summaryFindings, input.summaryState),
  });
}

function isValidInlineTarget(parsedDiff: ParsedDiff, target: Exclude<Finding['target'], { summaryOnly: true }>): boolean {
  const file = parsedDiff.files.find((candidate) => candidate.path === target.path);
  if (!file) return false;

  return file.hunks.some((hunk) =>
    hunk.lines.some((line) => {
      if (target.side === 'RIGHT') return line.newLine === target.line && (line.type === 'add' || line.type === 'context');
      return line.oldLine === target.line && (line.type === 'remove' || line.type === 'context');
    }),
  );
}

function renderReviewBody(findings: Finding[]): string {
  return `GitHub Agent found ${findings.length} finding${findings.length === 1 ? '' : 's'}.`;
}

function renderSummaryComment(findings: Finding[], summaryFindings: Finding[], state: SummaryState): string {
  const lines = [
    renderSummaryState(state),
    '',
    '## GitHub Agent Review Summary',
    '',
    `Total findings: ${findings.length}`,
    `Summary-only findings: ${summaryFindings.length}`,
  ];

  if (summaryFindings.length > 0) {
    lines.push('', '### Summary-only findings');
    for (const finding of summaryFindings) {
      lines.push('', `- **${finding.title}** (${finding.lens}, ${finding.severity}): ${finding.body}`);
    }
  }

  return lines.join('\n');
}

function formatFindingBody(finding: Finding): string {
  const lines = [`**${finding.title}**`, '', finding.body];

  if (finding.suggestion) {
    lines.push('', '```suggestion', finding.suggestion, '```');
  }

  lines.push('', `Evidence: ${finding.evidence}`);

  return lines.join('\n');
}

function isNotFoundError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
