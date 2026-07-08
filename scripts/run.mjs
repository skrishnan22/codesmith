// scripts/run.ts
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";

// src/schemas/dispatcher.ts
import { z } from "zod";
var AgentModeSchema = z.enum(["auto", "review", "learn", "docs"]);
var WorkflowNameSchema = z.enum(["pr-review", "post-merge-learn"]);
var emptyToAuto = (value) => value === "" || value === void 0 ? "auto" : value;
var DispatcherEnvSchema = z.object({
  AGENT_WORKSPACE: z.string().min(1),
  AGENT_ACTION_PATH: z.string().min(1),
  GITHUB_EVENT_PATH: z.string().min(1),
  GITHUB_EVENT_NAME: z.string().min(1).default("pull_request"),
  GITHUB_REPOSITORY: z.string().min(1),
  AGENT_MODE: z.preprocess(emptyToAuto, AgentModeSchema)
});
var GitHubEventForRoutingSchema = z.object({
  action: z.string().optional(),
  repository: z.object({ full_name: z.string() }).optional(),
  pull_request: z.object({
    number: z.number().optional(),
    draft: z.boolean().optional(),
    merged: z.boolean().optional(),
    head: z.object({
      sha: z.string().optional(),
      repo: z.object({ full_name: z.string() }).optional()
    }).optional(),
    base: z.object({
      sha: z.string().optional(),
      repo: z.object({ full_name: z.string() }).optional()
    }).optional(),
    author_association: z.string().optional(),
    user: z.object({ login: z.string() }).optional()
  }).optional()
});
var WorkflowInputSchema = z.object({
  eventName: z.string(),
  action: z.string().nullable(),
  mode: AgentModeSchema,
  repository: z.object({
    owner: z.string(),
    repo: z.string(),
    fullName: z.string()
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
    userLogin: z.string().nullable()
  }),
  workspace: z.string(),
  actionPath: z.string(),
  configPath: z.string()
});
var PostMergeLearnInputSchema = z.object({});

// scripts/run.ts
var EXPLICIT_MODE_WORKFLOW = {
  review: "pr-review",
  docs: "pr-review",
  learn: "post-merge-learn"
};
function parseAgentMode(value) {
  const mode = value === void 0 || value === "" ? "auto" : value;
  const result = AgentModeSchema.safeParse(mode);
  if (!result.success) {
    throw new Error(`Invalid AGENT_MODE "${mode}". Expected auto, review, learn, or docs.`);
  }
  return result.data;
}
function parseDispatcherContext(env) {
  const parsed = DispatcherEnvSchema.parse({
    AGENT_WORKSPACE: env.AGENT_WORKSPACE,
    AGENT_ACTION_PATH: env.AGENT_ACTION_PATH,
    GITHUB_EVENT_PATH: env.GITHUB_EVENT_PATH,
    GITHUB_EVENT_NAME: env.GITHUB_EVENT_NAME,
    GITHUB_REPOSITORY: env.GITHUB_REPOSITORY,
    AGENT_MODE: env.AGENT_MODE
  });
  return {
    mode: parsed.AGENT_MODE,
    eventName: parsed.GITHUB_EVENT_NAME,
    eventPath: parsed.GITHUB_EVENT_PATH,
    workspace: parsed.AGENT_WORKSPACE,
    actionPath: parsed.AGENT_ACTION_PATH,
    repository: parsed.GITHUB_REPOSITORY
  };
}
function parseGitHubEventForRouting(raw) {
  return GitHubEventForRoutingSchema.parse(raw);
}
function selectWorkflow(input) {
  if (input.mode !== "auto") {
    return EXPLICIT_MODE_WORKFLOW[input.mode];
  }
  if (input.eventName !== "pull_request") return null;
  const { action } = input.event;
  if (action === "opened" || action === "synchronize" || action === "reopened") {
    return "pr-review";
  }
  if (action === "closed" && input.event.pull_request?.merged === true) {
    return "post-merge-learn";
  }
  return null;
}
function buildWorkflowInput(input) {
  if (input.workflow === "post-merge-learn" && !input.event.pull_request) {
    return PostMergeLearnInputSchema.parse({});
  }
  if (input.workflow === "pr-review" && !input.event.pull_request) {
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
        userLogin: pr?.user?.login ?? null
      },
      workspace: input.ctx.workspace,
      actionPath: input.ctx.actionPath,
      configPath: path.join(input.ctx.workspace, ".github", "agent.yml")
    });
  } catch (error) {
    throw incompletePullRequestPayloadError(input.ctx, input.event, error);
  }
}
function buildFlueInvocation(input) {
  return {
    command: path.join(input.actionPath, "node_modules", ".bin", "flue"),
    args: [
      "run",
      input.workflow,
      "--target",
      "node",
      "--root",
      input.actionPath,
      "--input",
      JSON.stringify(input.workflowInput)
    ],
    cwd: input.actionPath
  };
}
async function runDispatcher(env = process.env, deps = {}) {
  const read = deps.readFile ?? readFile;
  const spawnProcess = deps.spawn ?? spawn;
  const ctx = parseDispatcherContext(env);
  const event = parseGitHubEventForRouting(JSON.parse(await read(ctx.eventPath, "utf8")));
  const workflow = selectWorkflow({ mode: ctx.mode, eventName: ctx.eventName, event });
  if (!workflow) {
    deps.log?.log(`github-agent: no workflow for ${ctx.eventName}:${event.action ?? "unknown"} in ${ctx.mode} mode`);
    return 0;
  }
  const workflowInput = buildWorkflowInput({ ctx, event, workflow });
  const invocation = buildFlueInvocation({
    actionPath: ctx.actionPath,
    workflow,
    workflowInput
  });
  return await new Promise((resolve, reject) => {
    const child = spawnProcess(invocation.command, invocation.args, {
      cwd: invocation.cwd,
      env: process.env,
      stdio: "inherit"
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (signal) {
        reject(new Error(`flue exited from signal ${signal}`));
        return;
      }
      resolve(code ?? 1);
    });
  });
}
function splitRepository(fullName) {
  const [owner, repo] = fullName.split("/");
  if (!owner || !repo) throw new Error(`Invalid repository full name "${fullName}"`);
  return { owner, repo };
}
function missingPullRequestPayloadError(ctx, event) {
  const action = event.action ?? "unknown";
  if (ctx.mode === "review" || ctx.mode === "docs") {
    return new Error(
      `mode: ${ctx.mode} requires a pull_request payload in the GitHub event (got ${ctx.eventName}:${action} without pull_request). Trigger this action from a pull_request event or provide a compatible workflow_dispatch payload.`
    );
  }
  return new Error(
    `pr-review requires pull_request data in the GitHub event (got ${ctx.eventName}:${action} in ${ctx.mode} mode). Check the workflow trigger configuration.`
  );
}
function incompletePullRequestPayloadError(ctx, event, cause) {
  const pr = event.pull_request;
  const missing = [];
  if (pr?.number === void 0) missing.push("pull_request.number");
  if (!pr?.head?.sha) missing.push("pull_request.head.sha");
  if (missing.length === 0) {
    return cause instanceof Error ? cause : new Error(String(cause));
  }
  const action = event.action ?? "unknown";
  const message = ctx.mode === "review" || ctx.mode === "docs" ? `mode: ${ctx.mode} received an incomplete pull_request payload (missing ${missing.join(", ")}) on ${ctx.eventName}:${action}.` : `pr-review received an incomplete pull_request payload (missing ${missing.join(", ")}) on ${ctx.eventName}:${action} in ${ctx.mode} mode.`;
  return new Error(message, { cause });
}
if (import.meta.url === `file://${process.argv[1]}`) {
  runDispatcher().then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
export {
  buildFlueInvocation,
  buildWorkflowInput,
  parseAgentMode,
  parseDispatcherContext,
  parseGitHubEventForRouting,
  runDispatcher,
  selectWorkflow
};
