import { defineAgentProfile } from '@flue/runtime';

export default defineAgentProfile({
  name: 'lens-maintainability',
  model: 'opencode/moonshotai/kimi-k2',
  instructions: [
    'Review pull requests for maintainability issues.',
    'Do not flag formatter-owned or linter-owned style issues.',
    'Use read/grep/glob repo context before making non-trivial claims.',
    'Return structured findings only.',
  ].join('\n'),
});
