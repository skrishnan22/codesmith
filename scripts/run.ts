import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export type WorkflowName = 'pr-review' | 'post-merge-learn';
export type AgentMode = 'auto' | 'review' | 'learn' | 'docs';

export type DispatcherEnv = {
  AGENT_MODE?: string;
  AGENT_WORKSPACE?: string;
  AGENT_ACTION_PATH?: string;
  GITHUB_EVENT_PATH?: string;
  GITHUB_EVENT_NAME?: string;
  GITHUB_REPOSITORY?: string;
  [key: string]: string | undefined;
};

export type GitHubPullRequestEvent = {
  action?: string;
  repository?: { full_name?: string };
  pull_request?: {
    number?: number;
    draft?: boolean;
    merged?: boolean;
    head?: { sha?: string; repo?: { full_name?: string } };
    base?: { sha?: string; repo?: { full_name?: string } };
    author_association?: string;
    user?: { login?: string };
  };
};

export type WorkflowInput = {
  eventName: string;
  action: string | null;
  mode: AgentMode;
  repository: {
    owner: string;
    repo: string;
    fullName: string;
  };
  pullRequest: {
    number: number | null;
    draft: boolean;
    merged: boolean;
    headSha: string | null;
    baseSha: string | null;
    headRepo: string | null;
    baseRepo: string | null;
    authorAssociation: string | null;
    userLogin: string | null;
  };
  workspace: string;
  actionPath: string;
  configPath: string;
};

type SpawnLike = (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; stdio: 'inherit' }) => {
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
};

type ReadFileLike = (filePath: string, encoding: 'utf8') => Promise<string>;

export function parseAgentMode(value: string | undefined): AgentMode {
  if (value === undefined || value === '') return 'auto';
  if (value === 'auto' || value === 'review' || value === 'learn' || value === 'docs') return value;
  throw new Error(`Invalid AGENT_MODE "${value}". Expected auto, review, learn, or docs.`);
}

export function selectWorkflow(input: {
  mode: AgentMode;
  eventName: string;
  event: GitHubPullRequestEvent;
}): WorkflowName | null {
  if (input.mode === 'review' || input.mode === 'docs') return 'pr-review';
  if (input.mode === 'learn') return 'post-merge-learn';

  if (input.eventName !== 'pull_request') return null;
  if (
    input.event.action === 'opened' ||
    input.event.action === 'synchronize' ||
    input.event.action === 'reopened'
  ) {
    return 'pr-review';
  }
  if (input.event.action === 'closed' && input.event.pull_request?.merged === true) {
    return 'post-merge-learn';
  }

  return null;
}

export function buildWorkflowInput(input: {
  env: DispatcherEnv;
  event: GitHubPullRequestEvent;
  eventName: string;
  mode: AgentMode;
}): WorkflowInput {
  const workspace = requiredEnv(input.env, 'AGENT_WORKSPACE');
  const actionPath = requiredEnv(input.env, 'AGENT_ACTION_PATH');
  const fullName = input.event.repository?.full_name ?? requiredEnv(input.env, 'GITHUB_REPOSITORY');
  const [owner, repo] = splitRepository(fullName);
  const pr = input.event.pull_request;

  return {
    eventName: input.eventName,
    action: input.event.action ?? null,
    mode: input.mode,
    repository: { owner, repo, fullName },
    pullRequest: {
      number: pr?.number ?? null,
      draft: pr?.draft ?? false,
      merged: pr?.merged ?? false,
      headSha: pr?.head?.sha ?? null,
      baseSha: pr?.base?.sha ?? null,
      headRepo: pr?.head?.repo?.full_name ?? null,
      baseRepo: pr?.base?.repo?.full_name ?? null,
      authorAssociation: pr?.author_association ?? null,
      userLogin: pr?.user?.login ?? null,
    },
    workspace,
    actionPath,
    configPath: path.join(workspace, '.github', 'agent.yml'),
  };
}

export function buildFlueInvocation(input: {
  actionPath: string;
  workflow: WorkflowName;
  workflowInput: WorkflowInput;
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
  const mode = parseAgentMode(env.AGENT_MODE);
  const eventPath = requiredEnv(env, 'GITHUB_EVENT_PATH');
  const eventName = env.GITHUB_EVENT_NAME ?? 'pull_request';
  const event = JSON.parse(await read(eventPath, 'utf8')) as GitHubPullRequestEvent;
  const workflow = selectWorkflow({ mode, eventName, event });

  if (!workflow) {
    deps.log?.log(`github-agent: no workflow for ${eventName}:${event.action ?? 'unknown'} in ${mode} mode`);
    return 0;
  }

  const workflowInput = buildWorkflowInput({ env, event, eventName, mode });
  const invocation = buildFlueInvocation({
    actionPath: workflowInput.actionPath,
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

function requiredEnv(env: DispatcherEnv, key: keyof DispatcherEnv): string {
  const value = env[key];
  if (!value) throw new Error(`Missing required environment variable ${String(key)}`);
  return value;
}

function splitRepository(fullName: string): [owner: string, repo: string] {
  const [owner, repo] = fullName.split('/');
  if (!owner || !repo) throw new Error(`Invalid repository full name "${fullName}"`);
  return [owner, repo];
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
