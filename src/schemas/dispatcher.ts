import { z } from 'zod';

export const AgentModeSchema = z.enum(['auto', 'review', 'learn', 'docs']);
export type AgentMode = z.infer<typeof AgentModeSchema>;

export const WorkflowNameSchema = z.enum(['pr-review', 'post-merge-learn']);
export type WorkflowName = z.infer<typeof WorkflowNameSchema>;

const emptyToAuto = (value: unknown) => (value === '' || value === undefined ? 'auto' : value);

export const DispatcherEnvSchema = z.object({
  AGENT_WORKSPACE: z.string().min(1),
  AGENT_ACTION_PATH: z.string().min(1),
  GITHUB_EVENT_PATH: z.string().min(1),
  GITHUB_EVENT_NAME: z.string().min(1).default('pull_request'),
  GITHUB_REPOSITORY: z.string().min(1),
  AGENT_MODE: z.preprocess(emptyToAuto, AgentModeSchema),
});

export type DispatcherContext = {
  mode: AgentMode;
  eventName: string;
  eventPath: string;
  workspace: string;
  actionPath: string;
  repository: string;
};

export const GitHubEventForRoutingSchema = z.object({
  action: z.string().optional(),
  repository: z.object({ full_name: z.string() }).optional(),
  pull_request: z
    .object({
      number: z.number().optional(),
      draft: z.boolean().optional(),
      merged: z.boolean().optional(),
      head: z
        .object({
          sha: z.string().optional(),
          repo: z.object({ full_name: z.string() }).optional(),
        })
        .optional(),
      base: z
        .object({
          sha: z.string().optional(),
          repo: z.object({ full_name: z.string() }).optional(),
        })
        .optional(),
      author_association: z.string().optional(),
      user: z.object({ login: z.string() }).optional(),
    })
    .optional(),
});

export type GitHubEventForRouting = z.infer<typeof GitHubEventForRoutingSchema>;

export const WorkflowInputSchema = z.object({
  eventName: z.string(),
  action: z.string().nullable(),
  mode: AgentModeSchema,
  repository: z.object({
    owner: z.string(),
    repo: z.string(),
    fullName: z.string(),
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
  workspace: z.string(),
  actionPath: z.string(),
  configPath: z.string(),
});

export type WorkflowInput = z.infer<typeof WorkflowInputSchema>;

export const PostMergeLearnInputSchema = z.object({});
export type PostMergeLearnInput = z.infer<typeof PostMergeLearnInputSchema>;

export type DispatcherWorkflowInput = WorkflowInput | PostMergeLearnInput;
