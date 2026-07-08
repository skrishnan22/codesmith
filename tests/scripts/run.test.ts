import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  buildFlueInvocation,
  buildWorkflowInput,
  parseAgentMode,
  parseDispatcherContext,
  runDispatcher,
  selectWorkflow,
} from '../../scripts/run.js';

const event = {
  action: 'opened',
  repository: { full_name: 'acme/widgets' },
  pull_request: {
    number: 42,
    draft: false,
    merged: false,
    head: { sha: 'head-sha', repo: { full_name: 'acme/widgets' } },
    base: { sha: 'base-sha', repo: { full_name: 'acme/widgets' } },
    author_association: 'COLLABORATOR',
    user: { login: 'sara' },
  },
};

const dispatcherContext = {
  mode: 'auto' as const,
  eventName: 'pull_request',
  eventPath: '/event.json',
  workspace: '/work/repo',
  actionPath: '/action/github-agent',
  repository: 'fallback/repo',
};

describe('parseAgentMode', () => {
  it('defaults to auto and rejects unknown modes', () => {
    expect(parseAgentMode(undefined)).toBe('auto');
    expect(parseAgentMode('docs')).toBe('docs');
    expect(() => parseAgentMode('ship-it')).toThrow(/Invalid AGENT_MODE/);
  });
});

describe('parseDispatcherContext', () => {
  it('parses required env vars once and normalizes empty mode to auto', () => {
    expect(
      parseDispatcherContext({
        AGENT_WORKSPACE: '/work/repo',
        AGENT_ACTION_PATH: '/action/github-agent',
        GITHUB_EVENT_PATH: '/event.json',
        GITHUB_REPOSITORY: 'acme/widgets',
        AGENT_MODE: '',
      }),
    ).toEqual({
      mode: 'auto',
      eventName: 'pull_request',
      eventPath: '/event.json',
      workspace: '/work/repo',
      actionPath: '/action/github-agent',
      repository: 'acme/widgets',
    });
  });

  it('throws when required env vars are missing', () => {
    expect(() => parseDispatcherContext({})).toThrow();
  });
});

describe('selectWorkflow', () => {
  it('routes pull request review events to pr-review', () => {
    expect(selectWorkflow({ mode: 'auto', eventName: 'pull_request', event })).toBe('pr-review');
    expect(selectWorkflow({ mode: 'auto', eventName: 'pull_request', event: { ...event, action: 'synchronize' } })).toBe(
      'pr-review',
    );
    expect(selectWorkflow({ mode: 'docs', eventName: 'workflow_dispatch', event: {} })).toBe('pr-review');
  });

  it('routes merged pull request close events to post-merge-learn', () => {
    expect(
      selectWorkflow({
        mode: 'auto',
        eventName: 'pull_request',
        event: { ...event, action: 'closed', pull_request: { ...event.pull_request, merged: true } },
      }),
    ).toBe('post-merge-learn');
    expect(selectWorkflow({ mode: 'learn', eventName: 'workflow_dispatch', event: {} })).toBe('post-merge-learn');
  });

  it('skips unsupported events without failing the action', () => {
    expect(
      selectWorkflow({
        mode: 'auto',
        eventName: 'pull_request',
        event: { ...event, action: 'closed', pull_request: { ...event.pull_request, merged: false } },
      }),
    ).toBeNull();
    expect(selectWorkflow({ mode: 'auto', eventName: 'push', event: {} })).toBeNull();
  });
});

describe('buildWorkflowInput', () => {
  it('passes repository, PR, workspace, action path, and config path to Flue', () => {
    expect(
      buildWorkflowInput({
        ctx: dispatcherContext,
        event,
        workflow: 'pr-review',
      }),
    ).toEqual({
      eventName: 'pull_request',
      action: 'opened',
      mode: 'auto',
      repository: { owner: 'acme', repo: 'widgets', fullName: 'acme/widgets' },
      pullRequest: {
        number: 42,
        draft: false,
        merged: false,
        headSha: 'head-sha',
        baseSha: 'base-sha',
        headRepo: 'acme/widgets',
        baseRepo: 'acme/widgets',
        authorAssociation: 'COLLABORATOR',
        userLogin: 'sara',
      },
      workspace: '/work/repo',
      actionPath: '/action/github-agent',
      configPath: '/work/repo/.github/agent.yml',
    });
  });

  it('falls back to dispatcher repository when event payload omits it', () => {
    expect(
      buildWorkflowInput({
        ctx: dispatcherContext,
        event: { ...event, repository: undefined },
        workflow: 'pr-review',
      }),
    ).toMatchObject({
      repository: { owner: 'fallback', repo: 'repo', fullName: 'fallback/repo' },
    });
  });

  it('returns empty input for forced learn runs without pull request payload', () => {
    expect(
      buildWorkflowInput({
        ctx: { ...dispatcherContext, mode: 'learn' },
        event: {},
        workflow: 'post-merge-learn',
      }),
    ).toEqual({});
  });

  it('throws when pr-review input is missing required pull request fields', () => {
    expect(() =>
      buildWorkflowInput({
        ctx: dispatcherContext,
        event: { action: 'opened' },
        workflow: 'pr-review',
      }),
    ).toThrow(/pr-review requires pull_request data/);
  });

  it('throws a clear error when explicit review or docs mode lacks pull request payload', () => {
    expect(() =>
      buildWorkflowInput({
        ctx: { ...dispatcherContext, mode: 'review', eventName: 'workflow_dispatch' },
        event: {},
        workflow: 'pr-review',
      }),
    ).toThrow(/mode: review requires a pull_request payload/);

    expect(() =>
      buildWorkflowInput({
        ctx: { ...dispatcherContext, mode: 'docs', eventName: 'workflow_dispatch' },
        event: {},
        workflow: 'pr-review',
      }),
    ).toThrow(/mode: docs requires a pull_request payload/);
  });

  it('throws a clear error when pull request payload is incomplete', () => {
    expect(() =>
      buildWorkflowInput({
        ctx: dispatcherContext,
        event: {
          action: 'opened',
          pull_request: { draft: false, merged: false },
        },
        workflow: 'pr-review',
      }),
    ).toThrow(/incomplete pull_request payload \(missing pull_request\.number, pull_request\.head\.sha\)/);
  });
});

describe('buildFlueInvocation', () => {
  it('spawns the action-local Flue CLI without a shell', () => {
    const workflowInput = buildWorkflowInput({
      ctx: { ...dispatcherContext, mode: 'review' },
      event,
      workflow: 'pr-review',
    });

    const invocation = buildFlueInvocation({
      actionPath: '/action/github-agent',
      workflow: 'pr-review',
      workflowInput,
    });

    expect(invocation.command).toBe('/action/github-agent/node_modules/.bin/flue');
    expect(invocation.cwd).toBe('/action/github-agent');
    expect(invocation.args.slice(0, 7)).toEqual(['run', 'pr-review', '--target', 'node', '--root', '/action/github-agent', '--input']);
    expect(JSON.parse(invocation.args[7] ?? '{}')).toMatchObject({
      mode: 'review',
      workspace: '/work/repo',
      actionPath: '/action/github-agent',
    });
  });
});

describe('runDispatcher', () => {
  it('reads the event and spawns the selected workflow', async () => {
    const calls: Array<{ command: string; args: string[]; cwd: string }> = [];
    const code = await runDispatcher(
      {
        AGENT_MODE: 'auto',
        AGENT_WORKSPACE: '/work/repo',
        AGENT_ACTION_PATH: '/action/github-agent',
        GITHUB_EVENT_PATH: '/event.json',
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_REPOSITORY: 'acme/widgets',
      },
      {
        readFile: async () => JSON.stringify(event),
        spawn: (command, args, options) => {
          calls.push({ command, args, cwd: options.cwd });
          const child = new EventEmitter();
          queueMicrotask(() => child.emit('exit', 0, null));
          return child as EventEmitter & {
            on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
            on(event: 'error', listener: (error: Error) => void): unknown;
          };
        },
      },
    );

    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe('/action/github-agent/node_modules/.bin/flue');
    expect(calls[0]?.args[1]).toBe('pr-review');
    expect(calls[0]?.cwd).toBe('/action/github-agent');
  });
});
