import { createHash } from 'node:crypto';

export type DiffLine = {
  type: 'context' | 'add' | 'remove';
  content: string;
  oldLine?: number;
  newLine?: number;
};

export type DiffHunk = {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
};

export type DiffFile = {
  path: string;
  oldPath?: string;
  hunks: DiffHunk[];
};

export type ParsedDiff = {
  files: DiffFile[];
};

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function parseUnifiedDiff(source: string): ParsedDiff {
  const files: DiffFile[] = [];
  let currentFile: DiffFile | undefined;
  let currentHunk: DiffHunk | undefined;
  let oldLine = 0;
  let newLine = 0;

  for (const line of source.split('\n')) {
    if (line.startsWith('diff --git ')) {
      currentFile = undefined;
      currentHunk = undefined;
      continue;
    }

    if (line.startsWith('--- ')) {
      if (!currentFile) {
        currentFile = { path: '', hunks: [] };
        files.push(currentFile);
      }
      currentFile.oldPath = cleanDiffPath(line.slice(4));
      continue;
    }

    if (line.startsWith('+++ ')) {
      if (!currentFile) {
        currentFile = { path: '', hunks: [] };
        files.push(currentFile);
      }
      currentFile.path = cleanDiffPath(line.slice(4));
      continue;
    }

    const hunkMatch = line.match(HUNK_HEADER);
    if (hunkMatch && currentFile) {
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[3]);
      currentHunk = {
        oldStart: oldLine,
        oldCount: Number(hunkMatch[2] ?? '1'),
        newStart: newLine,
        newCount: Number(hunkMatch[4] ?? '1'),
        lines: [],
      };
      currentFile.hunks.push(currentHunk);
      continue;
    }

    if (!currentHunk) continue;

    if (line.startsWith('+') && !line.startsWith('+++')) {
      currentHunk.lines.push({ type: 'add', content: line.slice(1), newLine });
      newLine += 1;
      continue;
    }

    if (line.startsWith('-') && !line.startsWith('---')) {
      currentHunk.lines.push({ type: 'remove', content: line.slice(1), oldLine });
      oldLine += 1;
      continue;
    }

    if (line.startsWith(' ')) {
      currentHunk.lines.push({ type: 'context', content: line.slice(1), oldLine, newLine });
      oldLine += 1;
      newLine += 1;
    }
  }

  return { files: files.filter((file) => file.path !== '') };
}

export function computePatchId(source: string): string {
  const normalized = source
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trimEnd();

  return createHash('sha256').update(normalized).digest('hex');
}

function cleanDiffPath(path: string): string {
  const withoutPrefix = path.replace(/^a\//, '').replace(/^b\//, '');
  return withoutPrefix === '/dev/null' ? withoutPrefix : withoutPrefix;
}
