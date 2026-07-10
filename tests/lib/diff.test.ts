import { describe, expect, it } from 'vitest';
import { computePatchId, parseUnifiedDiff } from '../../src/lib/diff.js';

const sampleDiff = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 export function a() {
-  return 1
+  return 2
 }
+export const b = 3
`;

describe('parseUnifiedDiff', () => {
  it('extracts files and hunk line mappings', () => {
    const diff = parseUnifiedDiff(sampleDiff);

    expect(diff.files).toHaveLength(1);
    expect(diff.files[0]?.path).toBe('src/a.ts');
    expect(diff.files[0]?.hunks[0]?.lines.map((line) => [line.type, line.oldLine, line.newLine])).toEqual([
      ['context', 1, 1],
      ['remove', 2, undefined],
      ['add', undefined, 2],
      ['context', 3, 3],
      ['add', undefined, 4],
    ]);
  });
});

describe('computePatchId', () => {
  it('is stable across trailing whitespace changes', () => {
    expect(computePatchId(sampleDiff)).toBe(computePatchId(`${sampleDiff}   \n`));
  });
});
