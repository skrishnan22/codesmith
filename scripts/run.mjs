import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

function parseAgentMode(value) {
  if (value === undefined || value === '') return 'auto';
  if (value === 'auto' || value === 'review' || value === 'learn' || value === 'docs') return value;
  throw new Error(`Invalid AGENT_MODE "${value}". Expected auto, review, learn, or docs.`);
}

function selectWorkflow(input) {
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

function buildWorkflowInput(input) {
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

function buildFlueInvocation(input) {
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

async function runDispatcher(env = process.env, deps = {}) {
  const read = deps.readFile ?? readFile;
  const spawnProcess = deps.spawn ?? spawn;
  const mode = parseAgentMode(env.AGENT_MODE);
  const eventPath = requiredEnv(env, 'GITHUB_EVENT_PATH');
  const eventName = env.GITHUB_EVENT_NAME ?? 'pull_request';
  const event = JSON.parse(await read(eventPath, 'utf8'));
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

  return await new Promise((resolve, reject) => {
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

function requiredEnv(env, key) {
  const value = env[key];
  if (!value) throw new Error(`Missing required environment variable ${key}`);
  return value;
}

function splitRepository(fullName) {
  const [owner, repo] = fullName.split('/');
  if (!owner || !repo) throw new Error(`Invalid repository full name "${fullName}"`);
  return [owner, repo];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runDispatcher()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}

export { buildFlueInvocation, buildWorkflowInput, parseAgentMode, runDispatcher, selectWorkflow };
