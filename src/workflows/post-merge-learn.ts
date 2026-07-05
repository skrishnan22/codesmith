import { defineAgent, defineWorkflow } from '@flue/runtime';
import { local } from '@flue/runtime/node';
import * as v from 'valibot';

const agent = defineAgent(() => ({
  model: process.env.AGENT_MODEL ?? 'opencode/qwen/qwen3-coder',
  sandbox: local({ cwd: process.env.AGENT_WORKSPACE ?? process.cwd() }),
}));

export default defineWorkflow({
  agent,
  input: v.object({}),
  output: v.object({
    status: v.literal('stub'),
    workflow: v.literal('post-merge-learn'),
  }),
  async run() {
    return { status: 'stub', workflow: 'post-merge-learn' } as const;
  },
});
