import { describe, expect, it } from 'vitest';
import { loadConfigFromString } from '../../src/lib/config.js';

describe('loadConfigFromString', () => {
  it('merges defaults into an empty config', () => {
    const config = loadConfigFromString('');

    expect(config.review.lenses).toEqual(['security', 'correctness', 'maintainability', 'tests', 'docs']);
    expect(config.review.precheck.js).toEqual({
      eslint: true,
      prettier: true,
      tsc: true,
      semgrep: false,
    });
    expect(config.trust.allowedBots).toEqual([]);
    expect(config.learning.analyst).toBe('opencode/qwen/qwen3-coder');
  });

  it('rejects a learning analyst model that matches a reviewer or judge model', () => {
    expect(() =>
      loadConfigFromString(`
model:
  perLens:
    correctness: opencode/qwen/qwen3-coder
learning:
  analyst: opencode/qwen/qwen3-coder
`),
    ).toThrow(/learning\.analyst must differ/i);
  });

  it('applies nested overrides without losing sibling defaults', () => {
    const config = loadConfigFromString(`
review:
  maxComments: 7
  precheck:
    js:
      prettier: false
model:
  perLens:
    correctness: opencode/custom/correctness
`);

    expect(config.review.maxComments).toBe(7);
    expect(config.review.precheck.js).toEqual({
      eslint: true,
      prettier: false,
      tsc: true,
      semgrep: false,
    });
    expect(config.model.perLens).toEqual({
      security: 'opencode/zai-org/glm-4.6',
      correctness: 'opencode/custom/correctness',
      maintainability: 'opencode/moonshotai/kimi-k2',
      tests: 'opencode/moonshotai/kimi-k2',
      docs: 'opencode/moonshotai/kimi-k2',
    });
  });
});
