export type SummaryState = {
  patchId: string;
  headSha: string;
  version: string;
};

const SUMMARY_START = '<!-- github-agent:v1:summary';
const SUMMARY_END = '-->';

export function renderSummaryState(state: SummaryState): string {
  return `${SUMMARY_START}\n${JSON.stringify(state)}\n${SUMMARY_END}`;
}

export function parseSummaryState(markdown: string): SummaryState | null {
  const start = markdown.indexOf(SUMMARY_START);
  if (start === -1) return null;

  const jsonStart = start + SUMMARY_START.length;
  const end = markdown.indexOf(SUMMARY_END, jsonStart);
  if (end === -1) return null;

  const rawJson = markdown.slice(jsonStart, end).trim();

  try {
    const parsed = JSON.parse(rawJson) as Partial<SummaryState>;
    if (typeof parsed.patchId !== 'string') return null;
    if (typeof parsed.headSha !== 'string') return null;
    if (typeof parsed.version !== 'string') return null;
    return {
      patchId: parsed.patchId,
      headSha: parsed.headSha,
      version: parsed.version,
    };
  } catch {
    return null;
  }
}
