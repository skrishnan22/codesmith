import { describe, expect, it } from 'vitest';
import { parseSummaryState, renderSummaryState } from '../../src/lib/state.js';

describe('summary state metadata', () => {
  it('round-trips hidden summary metadata', () => {
    const state = { patchId: 'abc123', headSha: 'def456', version: '0.1.0' };

    expect(parseSummaryState(renderSummaryState(state))).toEqual(state);
  });

  it('ignores malformed summary metadata', () => {
    expect(parseSummaryState('<!-- github-agent:v1:summary\nnot-json\n-->\nbody')).toBeNull();
    expect(parseSummaryState('ordinary comment')).toBeNull();
  });
});
