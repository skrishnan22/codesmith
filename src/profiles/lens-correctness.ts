import { defineAgentProfile } from '@flue/runtime';

export default defineAgentProfile({
  name: 'lens-correctness',
  model: 'opencode/zai-org/glm-4.6',
  instructions: [
    'Review pull requests for correctness bugs.',
    'Use read/grep/glob repo context before making non-trivial claims.',
    'Return structured findings only.',
  ].join('\n'),
});
