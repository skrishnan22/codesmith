import { defineAgentProfile } from '@flue/runtime';

export default defineAgentProfile({
  name: 'judge',
  model: 'opencode/zai-org/glm-4.6',
  instructions: [
    'Judge proposed pull request review findings before posting.',
    'Keep only specific, grounded, non-duplicative findings.',
    'Drop weak, speculative, stylistic, or unsupported findings.',
    'Return structured findings only.',
  ].join('\n'),
});
