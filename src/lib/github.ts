import { createHash } from 'node:crypto';
import { z } from 'zod';
import { parseSummaryState, type SummaryState } from './state.js';

type FingerprintInput = {
  path: string;
  line: number;
  side: 'LEFT' | 'RIGHT';
  lens: string;
  body: string;
};

type ParsedGitHubUrl = {
  owner: string;
  repo: string;
  type: 'pull' | 'issues';
  number: number;
};

type PullRequestRef = {
  owner: string;
  repo: string;
  pullNumber: number;
};

type GitHubDiffClient = {
  pulls: {
    get(input: {
      owner: string;
      repo: string;
      pull_number: number;
      mediaType: { format: 'diff' };
    }): Promise<{ data: unknown }>;
  };
};

type GitHubCommentClient = {
  issues: {
    listComments(input: {
      owner: string;
      repo: string;
      issue_number: number;
      per_page: 100;
    }): Promise<{ data: unknown }>;
  };
};

type GitHubReviewClient = GitHubCommentClient & {
  pulls: {
    createReview(input: CreateReviewPayload): Promise<unknown>;
  };
  issues: GitHubCommentClient['issues'] & {
    updateComment(input: {
      owner: string;
      repo: string;
      comment_id: number;
      body: string;
    }): Promise<unknown>;
    createComment(input: {
      owner: string;
      repo: string;
      issue_number: number;
      body: string;
    }): Promise<unknown>;
  };
};

type CreateReviewPayload = {
  owner: string;
  repo: string;
  pull_number: number;
  commit_id: string;
  event: 'COMMENT' | 'REQUEST_CHANGES';
  body: string;
  comments: Array<{
    path: string;
    line: number;
    side: 'LEFT' | 'RIGHT';
    start_line?: number;
    start_side?: 'LEFT' | 'RIGHT';
    body: string;
  }>;
};

type UpsertSummaryPayload = {
  owner: string;
  repo: string;
  issue_number: number;
  body: string;
};

const CommentBodySchema = z.object({
  body: z.string().nullable().optional(),
});

const CommentWithIdSchema = z.object({
  id: z.number().int(),
  body: z.string().nullable().optional(),
});

export function fingerprintComment(input: FingerprintInput): string {
  const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  return `<!-- github-agent:v1:hash=${hash} -->`;
}

export function parseGitHubUrl(source: string): ParsedGitHubUrl {
  const url = new URL(source);
  if (url.hostname !== 'github.com') {
    throw new Error('Expected a GitHub URL');
  }

  const [owner, repo, type, rawNumber] = url.pathname.split('/').filter(Boolean);
  if (!owner || !repo || (type !== 'pull' && type !== 'issues') || !rawNumber) {
    throw new Error('Unsupported GitHub URL shape');
  }

  const number = Number(rawNumber);
  if (!Number.isInteger(number) || number < 1) {
    throw new Error('GitHub URL number must be a positive integer');
  }

  return { owner, repo, type, number };
}

export async function fetchPullRequestDiff(github: GitHubDiffClient, input: PullRequestRef): Promise<string> {
  const response = await github.pulls.get({
    owner: input.owner,
    repo: input.repo,
    pull_number: input.pullNumber,
    mediaType: { format: 'diff' },
  });

  if (typeof response.data !== 'string') {
    throw new Error('GitHub pull request diff response was not a string');
  }

  return response.data;
}

export async function getPreviousSummaryStateFromGitHub(
  github: GitHubCommentClient,
  input: PullRequestRef,
): Promise<SummaryState | null> {
  const comments = await listIssueComments(github, input);

  for (const comment of comments) {
    const body = CommentBodySchema.parse(comment).body;
    if (!body) continue;

    const state = parseSummaryState(body);
    if (state) return state;
  }

  return null;
}

export function createGitHubReviewAdapter(github: GitHubReviewClient): {
  createReview(payload: CreateReviewPayload): Promise<void>;
  upsertSummaryComment(payload: UpsertSummaryPayload): Promise<void>;
} {
  return {
    async createReview(payload) {
      await github.pulls.createReview(payload);
    },
    async upsertSummaryComment(payload) {
      const comments = await listIssueComments(github, {
        owner: payload.owner,
        repo: payload.repo,
        pullNumber: payload.issue_number,
      });
      const summaryComment = comments
        .map((comment) => CommentWithIdSchema.safeParse(comment))
        .filter((result) => result.success)
        .map((result) => result.data)
        .find((comment) => comment.body && parseSummaryState(comment.body));

      if (summaryComment) {
        await github.issues.updateComment({
          owner: payload.owner,
          repo: payload.repo,
          comment_id: summaryComment.id,
          body: payload.body,
        });
        return;
      }

      await github.issues.createComment(payload);
    },
  };
}

async function listIssueComments(github: GitHubCommentClient, input: PullRequestRef): Promise<unknown[]> {
  const response = await github.issues.listComments({
    owner: input.owner,
    repo: input.repo,
    issue_number: input.pullNumber,
    per_page: 100,
  });

  if (!Array.isArray(response.data)) {
    throw new Error('GitHub issue comments response was not an array');
  }

  return response.data;
}
