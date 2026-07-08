import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  AgentModeSchema,
  DispatcherEnvSchema,
  GitHubEventForRoutingSchema,
  PostMergeLearnInputSchema,
  WorkflowInputSchema,
  type AgentMode,
  type DispatcherContext,
  type DispatcherWorkflowInput,
  type GitHubEventForRouting,
  type WorkflowName,
} from '../src/schemas/dispatcher.js';

export type { AgentMode, DispatcherContext, GitHubEventForRouting, WorkflowInput, WorkflowName } from '../src/schemas/dispatcher.js';
export type DispatcherEnv = NodeJS.ProcessEnv;

/** @deprecated Use GitHubEventForRouting */
export type GitHubPullRequestEvent = GitHubEventForRouting;

const EXPLICIT_MODE_WORKFLOW = {
  review: 'pr-review',
  docs: 'pr-review',
  learn: 'post-merge-learn',
} as const satisfies Record<Exclude<AgentMode, 'auto'>, WorkflowName>;

type SpawnLike = (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; stdio: 'inherit' }) => {
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
};

type ReadFileLike = (filePath: string, encoding: 'utf8') => Promise<string>;

export function parseAgentMode(value: string | undefined): AgentMode {
  const mode = value === undefined || value === '' ? 'auto' : value;
  const result = AgentModeSchema.safeParse(mode);
  if (!result.success) {
    throw new Error(`Invalid AGENT_MODE "${mode}". Expected auto, review, learn, or docs.`);
  }
  return result.data;
}

export function parseDispatcherContext(env: DispatcherEnv): DispatcherContext {
  const parsed = DispatcherEnvSchema.parse({
    AGENT_WORKSPACE: env.AGENT_WORKSPACE,
    AGENT_ACTION_PATH: env.AGENT_ACTION_PATH,
    GITHUB_EVENT_PATH: env.GITHUB_EVENT_PATH,
    GITHUB_EVENT_NAME: env.GITHUB_EVENT_NAME,
    GITHUB_REPOSITORY: env.GITHUB_REPOSITORY,
    AGENT_MODE: env.AGENT_MODE,
  });

  return {
    mode: parsed.AGENT_MODE,
    eventName: parsed.GITHUB_EVENT_NAME,
    eventPath: parsed.GITHUB_EVENT_PATH,
    workspace: parsed.AGENT_WORKSPACE,
    actionPath: parsed.AGENT_ACTION_PATH,
    repository: parsed.GITHUB_REPOSITORY,
  };
}

export function parseGitHubEventForRouting(raw: unknown): GitHubEventForRouting {
  return GitHubEventForRoutingSchema.parse(raw);
}

export function selectWorkflow(input: {
  mode: AgentMode;
  eventName: string;
  event: GitHubEventForRouting;
}): WorkflowName | null {
  if (input.mode !== 'auto') {
    return EXPLICIT_MODE_WORKFLOW[input.mode];
  }

  if (input.eventName !== 'pull_request') return null;

  const { action } = input.event;
  if (action === 'opened' || action === 'synchronize' || action === 'reopened') {
    return 'pr-review';
  }
  if (action === 'closed' && input.event.pull_request?.merged === true) {
    return 'post-merge-learn';
  }

  return null;
}

export function buildWorkflowInput(input: {
  ctx: DispatcherContext;
  event: GitHubEventForRouting;
  workflow: WorkflowName;
}): DispatcherWorkflowInput {
  if (input.workflow === 'post-merge-learn' && !input.event.pull_request) {
    return PostMergeLearnInputSchema.parse({});
  }

  if (input.workflow === 'pr-review' && !input.event.pull_request) {
    throw missingPullRequestPayloadError(input.ctx, input.event);
  }

  const fullName = input.event.repository?.full_name ?? input.ctx.repository;
  const { owner, repo } = splitRepository(fullName);
  const pr = input.event.pull_request;

  try {
    return WorkflowInputSchema.parse({
      eventName: input.ctx.eventName,
      action: input.event.action ?? null,
      mode: input.ctx.mode,
      repository: { owner, repo, fullName },
      pullRequest: {
        number: pr?.number,
        draft: pr?.draft ?? false,
        merged: pr?.merged ?? false,
        headSha: pr?.head?.sha,
        baseSha: pr?.base?.sha ?? null,
        headRepo: pr?.head?.repo?.full_name ?? null,
        baseRepo: pr?.base?.repo?.full_name ?? null,
        authorAssociation: pr?.author_association ?? null,
        userLogin: pr?.user?.login ?? null,
      },
      workspace: input.ctx.workspace,
      actionPath: input.ctx.actionPath,
      configPath: path.join(input.ctx.workspace, '.github', 'agent.yml'),
    });
  } catch (error) {
    throw incompletePullRequestPayloadError(input.ctx, input.event, error);
  }
}

export function buildFlueInvocation(input: {
  actionPath: string;
  workflow: WorkflowName;
  workflowInput: DispatcherWorkflowInput;
}): { command: string; args: string[]; cwd: string } {
  return {
    command: path.join(input.actionPath, 'node_modules', '.bin', 'flue'),
    args: [
      'run',
      input.workflow,
      '--target',
      'node',
      '--root',
      input.actionPath,
      '--input',
      JSON.stringify(input.workflowInput),
    ],
    cwd: input.actionPath,
  };
}

export async function runDispatcher(
  env: DispatcherEnv = process.env,
  deps: { readFile?: ReadFileLike; spawn?: SpawnLike; log?: Pick<Console, 'log'> } = {},
): Promise<number> {
  const read = deps.readFile ?? readFile;
  const spawnProcess = deps.spawn ?? spawn;
  const ctx = parseDispatcherContext(env);
  const event = parseGitHubEventForRouting(JSON.parse(await read(ctx.eventPath, 'utf8')));
  const workflow = selectWorkflow({ mode: ctx.mode, eventName: ctx.eventName, event });

  if (!workflow) {
    deps.log?.log(`github-agent: no workflow for ${ctx.eventName}:${event.action ?? 'unknown'} in ${ctx.mode} mode`);
    return 0;
  }

  const workflowInput = buildWorkflowInput({ ctx, event, workflow });
  const invocation = buildFlueInvocation({
    actionPath: ctx.actionPath,
    workflow,
    workflowInput,
  });

  return await new Promise<number>((resolve, reject) => {
    const child = spawnProcess(invocation.command, invocation.args, {
      cwd: invocation.cwd,
      env: process.env,
      stdio: 'inherit',
    });

    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (signal) {
        reject(new Error(`flue exited from signal ${signal}`));
        return;
      }
      resolve(code ?? 1);
    });
  });
}

function splitRepository(fullName: string): { owner: string; repo: string } {
  const [owner, repo] = fullName.split('/');
  if (!owner || !repo) throw new Error(`Invalid repository full name "${fullName}"`);
  return { owner, repo };
}

function missingPullRequestPayloadError(ctx: DispatcherContext, event: GitHubEventForRouting): Error {
  const action = event.action ?? 'unknown';

  if (ctx.mode === 'review' || ctx.mode === 'docs') {
    return new Error(
      `mode: ${ctx.mode} requires a pull_request payload in the GitHub event (got ${ctx.eventName}:${action} without pull_request). Trigger this action from a pull_request event or provide a compatible workflow_dispatch payload.`,
    );
  }

  return new Error(
    `pr-review requires pull_request data in the GitHub event (got ${ctx.eventName}:${action} in ${ctx.mode} mode). Check the workflow trigger configuration.`,
  );
}

function incompletePullRequestPayloadError(
  ctx: DispatcherContext,
  event: GitHubEventForRouting,
  cause: unknown,
): Error {
  const pr = event.pull_request;
  const missing: string[] = [];
  if (pr?.number === undefined) missing.push('pull_request.number');
  if (!pr?.head?.sha) missing.push('pull_request.head.sha');

  if (missing.length === 0) {
    return cause instanceof Error ? cause : new Error(String(cause));
  }

  const action = event.action ?? 'unknown';
  const message =
    ctx.mode === 'review' || ctx.mode === 'docs'
      ? `mode: ${ctx.mode} received an incomplete pull_request payload (missing ${missing.join(', ')}) on ${ctx.eventName}:${action}.`
      : `pr-review received an incomplete pull_request payload (missing ${missing.join(', ')}) on ${ctx.eventName}:${action} in ${ctx.mode} mode.`;

  return new Error(message, { cause });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runDispatcher()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
