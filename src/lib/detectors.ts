type PullRequestTrustInput = {
  head?: { repo?: { full_name?: string | null } | null } | null;
  base?: { repo?: { full_name?: string | null } | null } | null;
  author_association?: string | null;
  user?: { login?: string | null } | null;
};

type TrustOptions = {
  allowedBots: string[];
};

const TRUSTED_AUTHOR_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

export function isTrustedSource(pr: PullRequestTrustInput, options: TrustOptions): boolean {
  const headRepo = pr.head?.repo?.full_name;
  const baseRepo = pr.base?.repo?.full_name;
  const login = pr.user?.login ?? '';
  const authorAssociation = pr.author_association ?? '';

  if (!headRepo || !baseRepo || headRepo !== baseRepo) return false;
  if (!TRUSTED_AUTHOR_ASSOCIATIONS.has(authorAssociation)) return false;
  if (isBotLogin(login) && !options.allowedBots.includes(login)) return false;

  return true;
}

function isBotLogin(login: string): boolean {
  return login.endsWith('[bot]') || login.includes('bot');
}

export function isDraftPR(pr: { draft?: boolean | null }): boolean {
  return pr.draft === true;
}

export function isGeneratedOnly(files: Array<{ path: string; generated: boolean }>): boolean {
  return files.length > 0 && files.every((file) => file.generated);
}

export function isOversizedPR(
  stats: { changedLoc: number; changedFiles: number },
  threshold: { loc: number; files: number },
): boolean {
  return stats.changedLoc > threshold.loc || stats.changedFiles > threshold.files;
}

export function isPathExcluded(path: string, patterns: string[]): boolean {
  return patterns.some((pattern) => matchesPathPattern(path, pattern));
}

export function matchesPathPattern(path: string, pattern: string): boolean {
  if (pattern.endsWith('/**')) {
    return path.startsWith(pattern.slice(0, -3));
  }

  if (pattern.startsWith('**/*.')) {
    return path.endsWith(pattern.slice(4));
  }

  if (pattern.includes('*')) {
    const escaped = pattern
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*');
    return new RegExp(`^${escaped}$`).test(path);
  }

  return path === pattern;
}
