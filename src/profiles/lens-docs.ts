import { defineAgentProfile } from '@flue/runtime';

export default defineAgentProfile({
  name: 'lens-docs',
  model: 'opencode/moonshotai/kimi-k2',
  instructions: [
    'Review pull requests for documentation drift.',
    'Only suggest inline documentation edits when the documentation line is in the PR diff.',
    'Use summary-only findings when relevant documentation was not touched.',
    'Return structured findings only.',
  ].join('\n'),
});
