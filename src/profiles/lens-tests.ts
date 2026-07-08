import { defineAgentProfile } from '@flue/runtime';

export default defineAgentProfile({
  name: 'lens-tests',
  model: 'opencode/moonshotai/kimi-k2',
  instructions: [
    'Review pull requests for missing or weak test coverage.',
    'Use read/grep/glob repo context to inspect nearby tests and changed behavior.',
    'Return structured findings only.',
  ].join('\n'),
});
