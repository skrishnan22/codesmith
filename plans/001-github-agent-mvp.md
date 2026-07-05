# GitHub Agent MVP — Implementation Plan

A reusable GitHub Action built on the Flue agent framework that performs multi-lens AI code review on every eligible pull request, runs a post-merge learning loop that proposes skill and AGENTS.md updates from human review feedback, and includes doc-sync as a dedicated review lens. This document is the single source of truth for architecture, locked decisions, build order, and acceptance criteria. A new engineer or agent session should be able to implement v0.1.0 from this file alone.

## Table of Contents

1. [Goals & Non-Goals](#goals--non-goals)
2. [Framework Primer (Flue)](#framework-primer-flue)
3. [Locked Design Decisions](#locked-design-decisions)
4. [Architecture](#architecture)
5. [Repo Layout](#repo-layout)
6. [Config Schema](#config-schema)
7. [GitHub Action Interface](#github-action-interface)
8. [Testing Strategy](#testing-strategy)
9. [Build Plan](#build-plan)
10. [Design Decisions Appendix](#design-decisions-appendix)
11. [Open Items / v0.2+ Backlog](#open-items--v02-backlog)

---

## Goals & Non-Goals

### Goals

| Goal | Description |
|------|-------------|
| **Multi-lens PR review** | On every eligible PR open/sync, run security, correctness, maintainability, tests, and docs lenses in parallel; post batched inline comments plus a sticky summary |
| **Deterministic pre-pass** | Run eslint, Prettier checks, and tsc on touched JS/TS files only when the PR source is trusted; semgrep is optional and default off; skip LLM entirely when diff is too small, draft, or all generated |
| **Judge pass** | Frontier model filters, deduplicates, and grounds findings before posting; configurable off |
| **Learning loop** | On merged PR close, classify human review comments and auto-open a PR proposing `.agents/skills/*` and `AGENTS.md` updates; never auto-merge |
| **Doc-sync** | Implemented as the `docs` lens — inline `suggestion:` blocks only when the target documentation lines are already in the PR diff; otherwise summary-only findings |
| **Reusable Action** | Consumer repos add one workflow file using `skrishnan/github-agent@v0.1.0` in separate review and learning jobs |
| **Consumer config** | `.github/agent.yml` in the consumer repo controls models, lenses, paths, and learning guardrails |
| **Testability** | Tier A Vitest (always green, every commit) + Tier B evals (fixture repos, nightly + pre-release) |

### Non-Goals (v0.1.0)

| Non-Goal | Rationale |
|----------|-----------|
| Chunking by default | Median PR is ~180 LOC / ~6.5 files; chunking degrades agentic review quality. Oversized-PR fallback only above 800 LOC / 30 files |
| Learning-proposal dedupe | Deferred to human review during the learning PR |
| Non-JS deterministic pre-pass | v0.2 config hook for SARIF-based tools |
| Repo dependency graph pre-indexing | v0.2 — Greptile/Cubic-style cross-file indexing |
| Streaming inline comments | v0.2 — batched posting is sufficient for MVP |
| Confidence calibration study | v0.2 — needs real merged-PR corpus |
| Automated rule pruning | v0.2 — stale learned rules never auto-suppressed |
| Delayed learning queue | v0.2 — v0.1 opens learning PRs immediately after merge; durable delayed queues need an explicit store and scheduler |
| Privileged fork-PR review | v0.2 — v0.1 avoids `pull_request_target` checkout patterns; fork PRs without approved secrets are skipped or reviewed without LLM spend |

---

## Framework Primer (Flue)

Flue is a TypeScript agent harness (architecturally similar to Claude Code). The github-agent repo uses Flue as its runtime for orchestrating review workflows inside GitHub Actions.

### Core Primitives

| Primitive | Purpose | Location / Invocation |
|-----------|---------|----------------------|
| **`defineAgent`** | Default-exported agent definition; filename = agent address | `agents/<name>.ts` → returns `{ model, instructions, tools, skills, subagents, sandbox, cwd, thinkingLevel, compaction, durability, profile, actions }` |
| **`defineWorkflow`** | Typed TypeScript orchestration bound to an agent; one-shot invocation | `flue run <name> --input '{...}'` — natural fit for GHA (each PR event = one process) |
| **`defineAgentProfile`** | Reusable baseline for subagents | Delegated via `session.task({ agent: 'name' })` |
| **Imported skills / `defineSkill`** | Packaged markdown skills | Application-owned skills are imported with `with { type: 'skill' }` or created with `defineSkill`; workspace skills under `.agents/skills/` are discovered from the sandbox cwd |
| **`defineTool`** | Custom tools with Valibot-typed input/output | Exported from `src/lib/tools.ts` |
| **`local()` sandbox** | Host execution: real shell + real FS | `@flue/runtime/node` — required for `gh`, git, eslint in CI |

### Provider Registration

In `src/app.ts`:

```typescript
registerProvider('opencode', {
  api: 'openai',
  baseUrl: 'https://opencode.ai/zen/v1',
  apiKey: process.env.OPENCODE_API_KEY,
});
```

Additional providers (e.g. OpenRouter) can be registered from consumer `.github/agent.yml`.

### Session APIs

| API | Usage |
|-----|-------|
| `session.prompt(text, { result: v.object(...) })` | Structured LLM call with Valibot-validated output |
| `session.shell(cmd)` | Run shell commands (gh, git, eslint) |
| `session.skill('name', { args, result })` | Invoke packaged skill |
| `session.task(text, { agent, result })` | Delegate to subagent profile |
| `session.fs` | Filesystem access within sandbox |

### Discovery & Deployment

- **Discovery**: CLI scans `sourceRoot/agents/`, `workflows/`, `channels/` where source root resolves as `<root>/.flue` → `<root>/src` → `<root>`
- **Build**: `flue build --target node` → `dist/server.mjs`
- **One-shot**: `flue run <workflow>` for GHA invocation

### Why Flue for This Project

GitHub Actions are ephemeral, event-driven, and need real shell/git access. Flue's `defineWorkflow` + `local()` sandbox maps cleanly to "one PR event = one workflow run" without maintaining a long-lived server. Profile-based subagents (`lens-security`, `judge`, etc.) map to the plan-then-delegate review architecture validated by CodeRabbit and Cursor Bugbot.

---

## Locked Design Decisions

| Decision | Choice |
|----------|--------|
| Deployment | Reusable GitHub Action (`uses: skrishnan/github-agent@v0.1.0`) |
| Repo layout | Same repo hosts action + version tags |
| Packaging | Single npm package |
| Release artifact | v0.1 tags include compiled JS artifacts; consumer workflows never run TypeScript compilation |
| Orchestration pattern | Workflow-as-code: TypeScript owns control flow, branching, fan-out, retries, and state; LLM agents are bounded workers returning schemas |
| Default model provider | OpenCode Zen (OpenAI-compatible gateway at `https://opencode.ai/zen/v1`) |
| Model configuration | Per-role overrides in `.github/agent.yml` |
| Learning output | Auto-opened PR modifying `.agents/skills/*` and/or `AGENTS.md` / `CLAUDE.md`; human reviews and merges; no delayed queue in v0.1 |
| Doc-sync mode | Inline `suggestion:` blocks only for changed documentation lines; summary-only documentation findings otherwise; implemented as one more lens in the review pipeline |
| Consumer config | `.github/agent.yml` in consumer repo |
| Chunking | NOT used by default; oversized-PR fallback only (> 800 LOC / > 30 files) |
| Deterministic pre-pass | JS/TS built-in for v0.1 (eslint, Prettier check, tsc, semgrep); eslint/Prettier/tsc are trusted-source only; semgrep is optional/default off; other languages via v0.2 config hook |
| Judge/critique pass | On by default, configurable off |
| Dedupe of learning proposals | Skipped in v0.1 — humans catch during learning PR review |
| Testing | Tier A Vitest (fast, always green) + Tier B evals (fixture repos, on schedule + before releases) |
| Reviewer vs learning analyst models | Intentionally different models to avoid recursive self-training collapse |
| Security boundary | Review jobs never receive `contents: write`; learning PR creation runs only on trusted merged-PR events |

---

## Architecture

### Security & Trust Boundary

v0.1 has two separate execution contexts:

| Context | Trigger | Permissions | Allowed behavior |
|---------|---------|-------------|------------------|
| PR review | `pull_request` opened/synchronize/reopened | `contents: read`, `pull-requests: write`, `issues: write` | Read diff and checked-out files, run LLM review, post review comments and summary |
| Learning | `pull_request` closed + merged | `contents: write`, `pull-requests: write`, `issues: write` | Read merged PR discussion, create a branch, commit proposed skill/AGENTS.md updates, open learning PR |

The PR review context must never receive `contents: write`. The learning context must never run on unmerged PR code. This prevents a malicious PR from combining project-tool execution with repository write access.

Project tools (`eslint`, Prettier, `tsc`) are treated as code execution because repo-controlled config, plugins, and TypeScript project settings can execute arbitrary package code. Therefore:

- Run `eslint`, Prettier checks, and `tsc` only when `trust.isTrustedSource === true`.
- Default trusted source definition: same-repository branch opened by a repository collaborator.
- `trust.isTrustedSource === true` only when all of these are true:
  - `pull_request.head.repo.full_name === pull_request.base.repo.full_name`
  - `pull_request.author_association` is one of `OWNER`, `MEMBER`, or `COLLABORATOR`
  - `pull_request.user.login` is not a bot account unless present in `trust.allowedBots`
- `dependabot[bot]` and other bot authors are untrusted by default because dependency update PRs can modify project tooling and package scripts.
- Fork PRs are not trusted by default. If GitHub withholds `OPENCODE_API_KEY`, skip LLM review and post no comments rather than failing the workflow.
- Semgrep stays optional/default off. When enabled for untrusted PRs, use packaged rules and do not load repo-provided semgrep configuration unless the source is trusted.
- Lens subagents get read/grep/glob-style file access to the full checked-out repository under `AGENT_WORKSPACE`; do not expose `session.shell` or arbitrary network tools to model-callable review lenses.

### Scripted Workflow Orchestration

The plan borrows the dynamic workflow pattern from Claude-style workflows without coupling the project to Claude. In this repo, Flue provides the runtime and TypeScript owns the workflow shape.

Rules:

- Workflow code performs event parsing, skip checks, branching, concurrency, timeouts, aggregation, and posting.
- LLM agents do bounded jobs: plan review focus, review through one lens, judge findings, classify learning signals.
- Every LLM boundary returns Valibot-validated structured data. Invalid data becomes a workflow failure result, not an ad hoc prompt retry loop.
- Deterministic reducers own dedupe, max-comment capping, GitHub diff target validation, sticky summary state, and learning PR file writes.
- Lenses never decide whether to post directly. `postReview` is the only posting path.

`src/workflows/pr-review.ts` should read like an executable state machine:

```typescript
const reviewWorkflowAgent = defineAgent(() => ({
  model: process.env.AGENT_MODEL ?? 'opencode/moonshotai/kimi-k2',
  sandbox: local({ cwd: process.env.AGENT_WORKSPACE ?? process.cwd() }),
}));

export default defineWorkflow({
  agent: reviewWorkflowAgent,
  input: ReviewInputSchema,
  async run({ harness, input }) {
    const session = await harness.session();
    const context = await loadReviewContext(input);
    const precheck = await runPrecheck(context);
    if (precheck.skip) return precheck;

    const plan = await planReview(context, precheck, session);
    const lensResults = await runLensTasks(plan, context, session);
    const judged = await judgeFindings(lensResults, precheck, context, session);
    const postable = validatePostTargets(judged, context.diff);

    return postReview(postable, context);
  },
});
```

The same pattern applies to `post-merge-learn.ts`: fetch deterministic inputs, ask the analyst for classifications, reduce classifications into file proposals, validate allowlists, then open a PR.

### Per-PR Review Flow

Each PR open/sync/reopen triggers the `pr-review` workflow. The pipeline has five stages:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ 1. DETERMINISTIC PRE-PASS (no LLM)                                          │
│    - Skip if diff too small / draft PR / all files linguist-generated      │
│    - Run eslint/prettier/tsc only for trusted sources; semgrep optional/off  │
│    - Detect prior AI comments via fingerprint marker (dedupe basis)         │
│    - Read patch-ID from sticky summary metadata; skip if byte-identical      │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 2. ORCHESTRATOR AGENT (cheap model, e.g. opencode/moonshotai/kimi-k2)       │
│    - Sees WHOLE diff + PR metadata + tool findings from step 1              │
│    - Compresses (not truncates) low-signal content if diff is large         │
│      (deletion-only hunks, generated files, lockfiles → summaries)          │
│    - Emits task plan: which lenses to run, what to focus on                 │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 3. LENS SUBAGENTS in parallel (bounded concurrency over session.task calls) │
│    Profiles: lens-security, lens-correctness, lens-maintainability,         │
│              lens-tests, lens-docs                                          │
│    Model tier:                                                              │
│      - frontier (glm-4.6): security, correctness                            │
│      - cheaper (kimi-k2): maintainability, tests                            │
│      - cheaper (kimi-k2): docs                                              │
│    Each subagent receives:                                                  │
│      - FULL diff (not a slice)                                              │
│      - Orchestrator's plan                                                  │
│      - Tools: read, grep, glob over AGENT_WORKSPACE                         │
│      - Imported built-in skill + consumer rules from .agents/skills/*       │
│    Each emits findings[] with mandatory fields:                             │
│      { target, severity, title, body, confidence, evidence }                │
│    evidence = citation (file:line or quoted snippet) — required for judge   │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 4. JUDGE PASS (frontier model — glm-4.6, configurable to disable)           │
│    - Sees full diff + all lens findings + deterministic tool findings       │
│    - For each finding: KEEP / WEAKEN / DROP (with reasoning)                │
│    - Grounds each surviving finding in cited evidence; drops ungrounded     │
│    - Deduplicates within and across lenses                                    │
│    - Caps to review.maxComments (config)                                    │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 5. POST                                                                      │
│    - One GitHub review via gh api or Octokit                                  │
│    - Batched inline comments + sticky top-level summary                     │
│    - Each comment wrapped in <!-- github-agent:v1:hash=... --> fingerprint  │
│    - Summary comment overwritten in place across pushes (not appended)      │
│    - Store patch-ID in hidden summary metadata                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

#### Stage 1: Deterministic Pre-Pass

**Skip conditions** (no LLM spend):

- Draft PR (`pull_request.draft === true`)
- Diff below minimum size threshold (configurable; default: very small diffs)
- All changed files marked `linguist-generated` (when `respectLinguistGenerated: true`)
- Patch-ID hash matches last-reviewed state (byte-identical diff)

**Tool runners** (`lib/precheck.ts`):

| Tool | Scope | Output |
|------|-------|--------|
| eslint | Touched `.js`, `.jsx`, `.ts`, `.tsx`; trusted sources only | Structured findings with path, line, rule, message |
| prettier | Touched files covered by detected Prettier config; trusted sources only | Formatting findings; no LLM style comments for formatter-owned issues |
| tsc | Touched TS files (project-aware); trusted sources only | Type errors as findings |
| semgrep | Touched JS/TS (optional, default off) | Security/rule findings |

**Fingerprint detection**: Scan existing PR comments for `<!-- github-agent:v1:hash=... -->` markers. Used for dedupe and learning-loop source identification.

**Patch-ID**: SHA256 of normalized unified diff. Stored in the sticky summary comment metadata, not GHA cache:

```markdown
<!-- github-agent:v1:summary
{"patchId":"<sha256>","headSha":"<commit-sha>","version":"0.1.0"}
-->
```

If the patch-ID in the existing summary metadata matches the current normalized diff, skip review. If the summary comment is missing or malformed, review normally and rewrite the summary with fresh metadata.

#### Stage 2: Orchestrator

Profile: `profiles/orchestrator.ts`

The orchestrator is a cheap, fast model. Its job is planning, not deep analysis:

1. Ingest full diff + PR title/body/labels + pre-pass findings
2. Apply compression heuristics for large diffs:
   - Deletion-only hunks → one-line summary
   - Lockfiles / generated files → filename + line count only
   - Binary files → skip content
3. Emit structured plan:

```typescript
{
  lenses: ('security' | 'correctness' | 'maintainability' | 'tests' | 'docs')[],
  focusAreas: { lens: string; paths: string[]; rationale: string }[],
  skipReasons?: { lens: string; reason: string }[],
}
```

Consumer config `review.lenses` is the upper bound; orchestrator may skip lenses with nothing relevant.

#### Stage 3: Lens Subagents

Each lens is a `defineAgentProfile` with:

- Dedicated model from `config.model.perLens`
- Imported packaged skill at `src/skills/github-agent-pr-review-<lens>/SKILL.md`, imported in TypeScript with `with { type: 'skill' }` and registered on the profile
- Optional consumer rule file at `.agents/skills/pr-review-<lens>/rules.md` in the target repo, read by `readConsumerLensRules()` and injected into the delegated task prompt
- Built-in sandbox tools: read, grep, glob for on-demand context expansion across the checked-out repo

Built-in skill names are prefixed with `github-agent-` to avoid colliding with consumer workspace skills. v0.1 treats consumer customizations as markdown rule files rather than registered Flue skills; custom consumer-defined lens skills are deferred to v0.2.

**Repo-context access model**:

- The full unified PR diff is included in every lens prompt.
- The full consumer repository checkout is available under `AGENT_WORKSPACE`.
- Lenses may use read/grep/glob tools to inspect related files, callers, tests, docs, config, and local conventions.
- Lenses must not receive model-callable shell or network tools.
- Deterministic workflow code owns shell execution for project tools, and only runs those tools when the PR source is trusted.

**Impact sweep requirement**:

Before emitting a non-trivial finding, each lens should do a targeted impact sweep when the change can affect code outside the touched hunk:

1. Identify changed exported symbols, routes, config keys, public functions, or behavior contracts.
2. Use grep/glob to find likely callers, tests, docs, and config references in the rest of the repo.
3. Read the smallest relevant set of files needed to validate the impact.
4. Include impacted paths in `evidence` when the finding depends on out-of-diff context.

This gives review agents repo-level context without granting arbitrary execution. Findings that only restate the diff without checking obvious callers or related tests should be weakened or dropped by the judge.

**Maintainability lens boundary**:

The maintainability lens replaces the former `style` lens. It must not flag formatter-owned or linter-owned issues such as whitespace, quote style, semicolons, import formatting, or line wrapping. Those belong to deterministic eslint/Prettier checks. The maintainability lens is for judgment-based concerns: unclear naming, confusing ownership boundaries, duplicated local patterns, inconsistent API shape, missing use of existing helpers, or violations of team conventions from `AGENTS.md` and `.agents/skills/pr-review-maintainability/rules.md`.

**Finding schema** (Valibot-enforced):

```typescript
{
  target: {
    path: string;         // repo-relative file path
    line: number;         // 1-indexed line in the diff side below
    side: 'LEFT' | 'RIGHT';
    startLine?: number;   // optional multiline range
    startSide?: 'LEFT' | 'RIGHT';
  } | {
    summaryOnly: true;    // finding cannot be legally placed inline
    path?: string;
  };
  severity: 'error' | 'warning' | 'info' | 'suggestion';
  title: string;          // short headline
  body: string;           // markdown explanation
  confidence: number;     // 0.0–1.0
  evidence: string;       // required citation: "src/foo.ts:42" or quoted snippet
  lens: string;           // originating lens name
  suggestion?: string;    // optional GitHub suggestion block contents
}
```

`postReview` validates every inline target against the parsed unified diff before calling GitHub. If a finding's target is not present in the diff, `postReview` downgrades it to `summaryOnly` instead of attempting an invalid inline comment.

**Parallel execution**:

```typescript
const lensResults = await runWithConcurrency(
  plan.lenses,
  config.review.maxConcurrentLensTasks,
  async (lens) => {
    return withTimeout(config.review.lensTimeoutMs, () =>
      session.task(`Review this PR through the ${lens} lens.`, {
        agent: `lens-${lens}`,
        result: v.object({ findings: v.array(FindingSchema) }),
      }),
    );
  },
);
```

Each lens receives the **full diff**, not a chunk. This is a core architectural choice (see Design Decisions Appendix).

`runWithConcurrency` must preserve `Promise.allSettled` semantics:

- Successful lens outputs continue to the judge.
- Failed or timed-out lenses are converted into `LensFailure` records with `{ lens, reason, retryable }`.
- Lens failures appear in the sticky summary and logs.
- If every LLM lens fails, post only deterministic precheck findings and a summary-only failure note.
- Judge failure defaults to fail-closed for LLM findings (`review.judge.failOpen: false`): do not post unjudged LLM findings. Deterministic precheck findings may still be posted.

**Docs lens (feature 3)**: Same pipeline slot as other lenses. Emits GitHub `suggestion:` blocks only when the target documentation file and line are present in the PR diff. If code changed but relevant docs were not touched, emits a `summaryOnly` documentation-drift finding. Configurable via `docs.include` paths and `docs.onlyIfDocInPR`.

The docs lens exists because documentation drift is semantic, not formatter/linter style. It should use read/grep/glob to inspect public APIs, README/docs references, config names, and usage examples touched or implied by the PR. It should not commit docs directly in v0.1; it only comments or suggests changes through the review pipeline.

#### Stage 4: Judge Pass

Profile: `profiles/judge.ts`, skill: `src/skills/github-agent-judge/SKILL.md`

Disabled when `review.judge.enabled: false`.

For each finding from lenses + pre-pass:

| Verdict | Action |
|---------|--------|
| **KEEP** | Retain as-is; verify evidence grounds the claim |
| **WEAKEN** | Downgrade severity or confidence; rewrite body for accuracy |
| **DROP** | Remove — hallucinated, duplicate, or ungrounded |

Additional judge responsibilities:

- Cross-lens deduplication (same issue flagged by security and correctness → one comment)
- Within-lens deduplication
- Enforce `review.minConfidence` threshold
- Cap total comments to `review.maxComments`
- Merge pre-pass tool findings with LLM findings (tools take precedence on conflicts)

#### Stage 5: Post

Tool: `postReview` in `lib/tools.ts`

- Creates a single GitHub review (event type from config: `COMMENT` or `REQUEST_CHANGES`)
- Inline comments batched per GitHub API limits
- Top-level summary comment with lens breakdown, counts, and links
- Every comment body prefixed/suffixed with fingerprint: `<!-- github-agent:v1:hash=<sha256> -->`
- Summary comment: find existing agent summary by marker and update in place
- Persist patch-ID in hidden summary metadata for skip-on-identical-diff

### Learning Loop Flow

Triggered on `pull_request: closed` where `merged === true`. Workflow: `post-merge-learn.ts`.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ 1. FETCH                                                                     │
│    - AI review comments (identified by fingerprint marker)                  │
│    - Human review comments (inline + top-level)                             │
│    - PR conversation comments                                               │
│    - Final merged diff                                                       │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 2. CLASSIFY (learning-analyst subagent)                                      │
│    Model: intentionally DIFFERENT from reviewer models                      │
│    For each human comment, classify:                                        │
│      - missed_by_ai        → AI should have caught this                     │
│      - team_preference     → stylistic/convention, not a bug                  │
│      - false_positive_on_ai → human disagreed with AI finding               │
│      - context_only        → informational, no rule to extract                │
│    Only proceed if confidence >= learning.minSignalConfidence (0.8)         │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 3. PROPOSE                                                                   │
│    missed_by_ai      → update .agents/skills/pr-review-<lens>/rules.md      │
│    team_preference   → append to AGENTS.md under ## Team Conventions        │
│    false_positive    → update offending lens rules.md with "Do not flag"    │
│    Path-scope: rules default to file glob of source comment, not global     │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 4. OPEN LEARNING PR                                                          │
│    Branch: github-agent/learnings-from-pr-<n>                               │
│    Label: agent-learning (configurable)                                     │
│    Body: citation table linking each proposal → source comment permalink    │
│    Guardrails: never modify code files; cap learning.maxProposals;          │
│                allowlist paths from learning.allowUpdates                   │
└─────────────────────────────────────────────────────────────────────────────┘
```

#### Learning Guardrails

| Guardrail | Implementation |
|-----------|----------------|
| No code file modifications | `openLearningPR` tool rejects paths outside `learning.allowUpdates` |
| Max proposals | Cap at `learning.maxProposals` (default 10) per PR |
| Path allowlist | Default: `[.agents/skills/**, AGENTS.md, CLAUDE.md]` |
| Human approval | Learning PRs are opened immediately in v0.1 but never auto-merged |
| Analyst model separation | `learning.analyst` must differ from all reviewer models |
| OEP poisoning awareness | Only mine comments from merged PRs by repo collaborators; never auto-apply rules from PR author suggestions |

#### Classification → Output Mapping

| Classification | Target File | Content Shape |
|----------------|-------------|---------------|
| `missed_by_ai` | `.agents/skills/pr-review-<lens>/rules.md` | Scoped rule with glob pattern from source file |
| `team_preference` | `AGENTS.md` § `## Team Conventions (learned)` | Bullet with context and source PR link |
| `false_positive_on_ai` | `.agents/skills/pr-review-<lens>/rules.md` | `Do not flag:` bullet with counter-example and source PR link |
| `context_only` | (none) | Discarded |

Consumer rule files are markdown, not executable skills in v0.1. `readConsumerLensRules()` creates a missing `rules.md` when learning proposes a new rule and preserves these optional sections when present:

- `## Do flag`
- `## Do not flag`
- `## Examples`

Scope modes (`learning.scope`):

- `path` — rule applies to directory glob of source comment (default)
- `file` — rule applies to exact file
- `global` — rule applies repo-wide (opt-in)

### Oversized-PR Fallback

Only activates when diff exceeds `review.oversized.threshold` (default: 800 LOC changed / 30 files changed).

**Strategy**: `file-group` — split by related file groups, never raw line-count chunks.

```
Whole PR diff
      │
      ▼
Group by: same directory, same package (package.json boundary)
      │
      ▼
┌──────────┐  ┌──────────┐  ┌──────────┐
│ Group A  │  │ Group B  │  │ Group C  │
│ src/api/ │  │ src/ui/  │  │ tests/   │
└──────────┘  └──────────┘  └──────────┘
      │              │              │
      ▼              ▼              ▼
  Lens subagents per group (parallel)
  Each receives:
    - Group diff (full content for group's files)
    - Orchestrator's whole-PR plan/summary (awareness of unseen context)
      │
      ▼
  Full-context judge pass (always, regardless of group count)
```

Groups keep related files together to preserve semantic context. The orchestrator's whole-PR summary is injected into every group subagent so each retains awareness of what it cannot fully see.

---

## Repo Layout

```
github-agent/
├─ action.yml                       # composite GHA entrypoint
├─ flue.config.ts                   # target: node
├─ package.json
├─ pnpm-lock.yaml
├─ tsconfig.json
├─ biome.jsonc
├─ vitest.config.ts
├─ dist/
│  └─ server.mjs                    # committed release artifact from `flue build --target node`
├─ src/
│  ├─ app.ts                        # registerProvider(opencode) + observe()
│  ├─ workflows/
│  │  ├─ pr-review.ts               # feature 1 + feature 3 (docs lens)
│  │  └─ post-merge-learn.ts        # feature 2
│  ├─ profiles/
│  │  ├─ orchestrator.ts
│  │  ├─ lens-security.ts
│  │  ├─ lens-correctness.ts
│  │  ├─ lens-maintainability.ts
│  │  ├─ lens-tests.ts
│  │  ├─ lens-docs.ts
│  │  ├─ judge.ts
│  │  └─ learning-analyst.ts
│  ├─ skills/                       # packaged SKILL.md defaults (imported with type: 'skill')
│  │  ├─ github-agent-pr-review-security/SKILL.md
│  │  ├─ github-agent-pr-review-correctness/SKILL.md
│  │  ├─ github-agent-pr-review-maintainability/SKILL.md
│  │  ├─ github-agent-pr-review-tests/SKILL.md
│  │  ├─ github-agent-pr-review-docs/SKILL.md
│  │  ├─ github-agent-comment-triage/SKILL.md
│  │  └─ github-agent-judge/SKILL.md
│  ├─ lib/
│  │  ├─ config.ts                  # load & validate .github/agent.yml
│  │  ├─ github.ts                  # thin gh/Octokit helpers
│  │  ├─ diff.ts                    # diff parsing, hunk mapping, patch-ID hashing
│  │  ├─ detectors.ts               # linguist-generated, draft PR, oversized checks
│  │  ├─ precheck.ts                # eslint / prettier / tsc / semgrep runners
│  │  ├─ state.ts                   # sticky-summary metadata parsing/writing
│  │  └─ tools.ts                   # defineTool exports (postReview, openLearningPR, fingerprint, etc.)
│  └─ schemas.ts                    # Valibot schemas (findings, config, proposal, etc.)
├─ scripts/
│  ├─ run.ts                        # wrapper source (event -> workflow)
│  └─ run.mjs                       # committed release artifact invoked by action.yml
├─ evals/
│  ├─ fixtures/
│  │  ├─ repos/                     # small self-contained repos with planted issues
│  │  └─ diffs/                     # .patch files paired with fixtures
│  ├─ pr-review/*.eval.ts
│  ├─ learning/*.eval.ts
│  ├─ doc-sync/*.eval.ts
│  ├─ runner.ts                     # scores actual findings vs. expect
│  └─ results/baseline.json
├─ tests/
│  ├─ lib/*.test.ts
│  ├─ workflows/*.test.ts
│  └─ fixtures/
├─ examples/
│  └─ consumer-workflow.yml         # what consumer repos put in .github/workflows/
├─ README.md
├─ AGENTS.md                        # instructions for the agent itself (dogfooding target)
└─ CHANGELOG.md
```

### Key File Responsibilities

| File | Responsibility |
|------|----------------|
| `src/app.ts` | Provider registration, global observe hook (JSON log for GHA artifact) |
| `src/workflows/pr-review.ts` | Main review pipeline orchestration |
| `src/workflows/post-merge-learn.ts` | Post-merge learning loop |
| `src/schemas.ts` | Single source of Valibot schemas shared by workflows, tools, tests |
| `src/lib/config.ts` | Load `.github/agent.yml`, merge defaults, validate |
| `src/lib/diff.ts` | Unified diff parsing, hunk-to-line/side mapping, GitHub review target validation, patch-ID hashing |
| `src/lib/detectors.ts` | Skip-condition checks (draft, generated, oversized, path filters, trusted-source detection) |
| `src/lib/precheck.ts` | eslint/Prettier/tsc/semgrep invocation and output parsing |
| `src/lib/state.ts` | Parse and render hidden sticky-summary metadata containing patch-ID/head SHA |
| `src/lib/github.ts` | Octokit factory, fingerprint helpers, gh CLI wrappers |
| `src/lib/tools.ts` | Flue tools exposed to agent profiles |
| `scripts/run.ts` | GHA entrypoint: reads event, dispatches to correct workflow(s) |
| `scripts/run.mjs` | Compiled GHA entrypoint checked into release tags |
| `dist/server.mjs` | Flue build artifact checked into release tags |

---

## Config Schema

Consumer repos place this file at `.github/agent.yml`. Loaded and validated by `src/lib/config.ts`.

```yaml
model:
  orchestrator: opencode/moonshotai/kimi-k2
  judge:        opencode/zai-org/glm-4.6
  perLens:
    security:    opencode/zai-org/glm-4.6
    correctness: opencode/zai-org/glm-4.6
    maintainability: opencode/moonshotai/kimi-k2
    tests:       opencode/moonshotai/kimi-k2
    docs:        opencode/moonshotai/kimi-k2

providers:                          # optional; register additional providers
  openrouter:
    baseUrl: https://openrouter.ai/api/v1
    apiKeyEnv: OPENROUTER_API_KEY

review:
  enabled: true
  lenses: [security, correctness, maintainability, tests, docs]
  minConfidence: 0.7
  maxComments: 20
  maxConcurrentLensTasks: 5
  lensTimeoutMs: 180000
  paths:
    include: ['**/*']
    exclude: ['dist/**', 'vendor/**', '**/*.snap', '**/__generated__/**']
  respectLinguistGenerated: true
  event: COMMENT                    # COMMENT | REQUEST_CHANGES (opt-in)
  judge:
    enabled: true
    failOpen: false
  oversized:
    threshold: { loc: 800, files: 30 }
    strategy: file-group
  precheck:
    js:
      eslint: true
      prettier: true
      tsc: true
      semgrep: false

trust:
  trustedSource: same-repo-collaborator
  runProjectToolsForUntrusted: false
  allowedBots: []

learning:
  enabled: true
  minSignalConfidence: 0.8
  maxProposals: 10
  scope: path                       # global | path | file
  analyst: opencode/qwen/qwen3-coder
  prLabel: agent-learning
  allowUpdates: [.agents/skills/**, AGENTS.md, CLAUDE.md]

docs:
  include: ['README.md', 'docs/**/*.md', 'AGENTS.md', 'CLAUDE.md']
  onlyIfDocInPR: false              # false = run docs lens even when output must be summary-only
```

### Config Field Reference

| Section | Key | Default | Description |
|---------|-----|---------|-------------|
| `model` | `orchestrator` | `kimi-k2` | Planning agent model |
| `model` | `judge` | `glm-4.6` | Judge/critique model |
| `model.perLens.*` | per lens | see YAML | Override model per review lens |
| `review` | `enabled` | `true` | Master switch for review |
| `review` | `lenses` | all five | Which lenses to run |
| `review` | `minConfidence` | `0.7` | Minimum confidence to post |
| `review` | `maxComments` | `20` | Hard cap on inline comments |
| `review` | `maxConcurrentLensTasks` | `5` | Maximum concurrent lens subagent tasks |
| `review` | `lensTimeoutMs` | `180000` | Per-lens timeout before converting the lens result to `LensFailure` |
| `review` | `event` | `COMMENT` | GitHub review event type |
| `review.judge` | `enabled` | `true` | Enable judge pass |
| `review.judge` | `failOpen` | `false` | When `false`, judge failure suppresses unjudged LLM findings |
| `review.oversized` | `threshold` | `{ loc: 800, files: 30 }` | When to activate file-group fallback |
| `review.precheck.js` | `eslint/prettier/tsc/semgrep` | see YAML | Deterministic tool toggles |
| `trust` | `trustedSource` | `same-repo-collaborator` | Which PR sources may run project tools like eslint/Prettier/tsc |
| `trust` | `runProjectToolsForUntrusted` | `false` | Must stay false for v0.1 unless the consumer explicitly accepts code-execution risk |
| `trust` | `allowedBots` | `[]` | Bot logins allowed to count as trusted when the PR also comes from the same repo |
| `learning` | `enabled` | `true` | Master switch for learning loop |
| `learning` | `minSignalConfidence` | `0.8` | Minimum classification confidence |
| `learning` | `maxProposals` | `10` | Cap proposals per merged PR |
| `learning` | `scope` | `path` | Rule scoping strategy |
| `learning` | `analyst` | `qwen3-coder` | Must differ from every reviewer and judge model configured above |
| `docs` | `include` | see YAML | Doc file globs for docs lens |
| `docs` | `onlyIfDocInPR` | `false` | When `true`, skip docs lens if no doc files changed; when `false`, allow summary-only doc-drift findings |

---

## GitHub Action Interface

### action.yml (this repo)

```yaml
name: 'github-agent'
description: 'AI PR reviewer, doc sync, and learning loop powered by Flue'
inputs:
  mode:               { description: 'review | learn | docs | auto', default: 'auto' }
  model:              { description: 'Model override', required: false }
  github-token:       { description: 'Token override; defaults to github.token in env expression', required: false }
  opencode-api-key:   { required: false }
runs:
  using: 'composite'
  steps:
    - uses: actions/checkout@v4
      with: { fetch-depth: 0 }
    - uses: actions/setup-node@v4
      with: { node-version: '22' }
    - shell: bash
      working-directory: ${{ github.action_path }}
      run: corepack enable
    - shell: bash
      working-directory: ${{ github.action_path }}
      run: pnpm install --prod --frozen-lockfile
    - shell: bash
      working-directory: ${{ github.workspace }}
      run: node "${{ github.action_path }}/scripts/run.mjs"
      env:
        GH_TOKEN:            ${{ inputs.github-token || github.token }}
        OPENCODE_API_KEY:    ${{ inputs.opencode-api-key }}
        AGENT_MODE:          ${{ inputs.mode }}
        AGENT_MODEL:         ${{ inputs.model }}
        AGENT_WORKSPACE:     ${{ github.workspace }}
        AGENT_ACTION_PATH:   ${{ github.action_path }}
        GITHUB_EVENT_PATH:   ${{ github.event_path }}
        GITHUB_REPOSITORY:   ${{ github.repository }}
```

`scripts/run.ts` must treat `AGENT_WORKSPACE` as the consumer repository root and configure Flue's `local({ cwd: process.env.AGENT_WORKSPACE })` accordingly. Application code and dependencies live under `AGENT_ACTION_PATH`; repo config, `.agents/skills`, diffs, and project files live under `AGENT_WORKSPACE`.

Runtime packaging contract:

- Release tags must include `scripts/run.mjs`, `dist/server.mjs`, `package.json`, and `pnpm-lock.yaml`.
- `scripts/run.mjs` is compiled before release and committed/tagged; consumer workflows must not compile TypeScript.
- `@flue/runtime`, the Flue CLI package, Valibot, Octokit, and other action runtime libraries must be production dependencies, not dev dependencies.
- `pnpm install --prod --frozen-lockfile` installs action runtime dependencies in `AGENT_ACTION_PATH` only. It must not install or run dependencies from the consumer repository.

### Event Dispatcher (`scripts/run.ts`)

Reads `$GITHUB_EVENT_PATH` and routes:

| Event | Condition | Workflow(s) |
|-------|-----------|-------------|
| `pull_request` | `opened`, `synchronize`, `reopened` | `pr-review` (includes docs lens) |
| `pull_request` | `closed` + `merged == true` | `post-merge-learn` |
| Manual | `mode: review` | `pr-review` only |
| Manual | `mode: learn` | `post-merge-learn` only |

Dispatcher execution contract:

1. Parse GitHub event JSON from `GITHUB_EVENT_PATH`.
2. Build a typed input object containing repository metadata, PR metadata, event action, `AGENT_WORKSPACE`, `AGENT_ACTION_PATH`, and config path.
3. Choose the workflow name (`pr-review` or `post-merge-learn`) from `AGENT_MODE` plus event type.
4. Spawn the action-local Flue CLI without a shell:

```typescript
spawn(
  path.join(AGENT_ACTION_PATH, 'node_modules/.bin/flue'),
  [
    'run',
    workflowName,
    '--target',
    'node',
    '--root',
    AGENT_ACTION_PATH,
    '--input',
    JSON.stringify(input),
  ],
  { cwd: AGENT_ACTION_PATH, env: process.env, stdio: 'inherit' },
);
```

The workflow uses `AGENT_WORKSPACE` for repo reads and project-tool execution. It uses `AGENT_ACTION_PATH` only for packaged code, built-in skills, and action-local dependencies.

Exit codes:

- Nonzero on dispatcher setup failure, invalid event input, invalid config, GitHub posting failure, or learning PR creation failure.
- Zero when the workflow deliberately skips review because of draft/trivial/generated/identical diff conditions or missing LLM credentials on an untrusted fork.
- Lens failures are workflow results, not dispatcher failures, unless every required posting path also fails.

### Consumer Workflow Example

Placed in the consumer repo at `.github/workflows/ai-review.yml`:

```yaml
name: AI Review
on:
  pull_request:
    types: [opened, synchronize, reopened, closed]
jobs:
  review:
    if: github.event.action != 'closed'
    runs-on: ubuntu-latest
    permissions:
      contents: read         # read checkout and diff only
      pull-requests: write   # post review comments
      issues: write          # create/update sticky summary comment
    steps:
      - uses: skrishnan/github-agent@v0.1.0
        with:
          mode: review
          opencode-api-key: ${{ secrets.OPENCODE_API_KEY }}

  learn:
    if: github.event.action == 'closed' && github.event.pull_request.merged == true
    runs-on: ubuntu-latest
    permissions:
      contents: write        # create learning branch and commit
      pull-requests: write   # open learning PR
      issues: write          # apply learning label
    steps:
      - uses: skrishnan/github-agent@v0.1.0
        with:
          mode: learn
          opencode-api-key: ${{ secrets.OPENCODE_API_KEY }}
```

### Required Secrets

| Secret | Required | Purpose |
|--------|----------|---------|
| `OPENCODE_API_KEY` | Yes (unless provider overridden) | OpenCode Zen API access |
| `GITHUB_TOKEN` | Auto-provided | PR comments, reviews, branch creation |

### Required Permissions

| Permission | Purpose |
|------------|---------|
| `contents: read` | Required for PR review checkout and diff reading |
| `pull-requests: write` | Required for review comments and learning PR creation |
| `issues: write` | Required for sticky summary issue comments and learning labels |
| `contents: write` | Learning job only; required to create learning-PR branches and commits |

Fork PR behavior: GitHub does not expose normal repository secrets to untrusted fork PRs on `pull_request`. v0.1 should skip LLM review when `OPENCODE_API_KEY` is absent and report a neutral skipped status in logs. Do not switch the example workflow to `pull_request_target` in v0.1.

---

## Testing Strategy

### Tier A — Vitest (Fast, Deterministic, Always Green)

Runs on every commit and PR via `pnpm test`.

#### Pure Function Tests (`tests/lib/`)

| Module | Test Focus | Example Assertions |
|--------|------------|-------------------|
| `config.ts` | Valibot parsing, default merging, invalid YAML rejection | Missing required fields throw; defaults applied; learning analyst differs from all reviewer/judge models |
| `diff.ts` | Unified diff parsing, hunk-to-line mapping, patch-ID hashing | Known diff → expected file list, diff targets, line sides, stable SHA256 |
| `github.ts` | URL parsing, fingerprint hash generation | Comment body → `<!-- github-agent:v1:hash=abc123 -->` |
| `detectors.ts` | Draft PR, linguist-generated, oversized, path exclusion, trusted-source detection | Fork PR untrusted; first-time contributor untrusted; same-repo collaborator trusted; `dependabot[bot]` untrusted unless allowlisted |
| `state.ts` | Sticky summary metadata parse/render | Existing summary metadata → patch-ID; malformed metadata ignored safely |
| `schemas.ts` | Finding/Proposal schema validation | Invalid finding (missing evidence) rejected |

#### Tool Contract Tests (`tests/lib/tools.test.ts`)

Mock Octokit; assert exact API payloads:

| Tool | Assertions |
|------|------------|
| `postReview` | Correct review event type; inline comments include path, line, side/range; invalid targets become summary-only; fingerprint present |
| `openLearningPR` | Branch name, commit files, PR body citation table, label applied |
| `fingerprintComment` | Deterministic hash from target+body+lens |

#### Dispatcher Contract Tests (`tests/scripts/run.test.ts`)

Mock `child_process.spawn`; assert:

- Open/sync/reopen PR events route to `flue run pr-review --target node --root $AGENT_ACTION_PATH`.
- Merged close events route to `flue run post-merge-learn --target node --root $AGENT_ACTION_PATH`.
- Input JSON includes `AGENT_WORKSPACE` and `AGENT_ACTION_PATH`.
- Manual `mode` overrides event-derived routing.
- Missing `OPENCODE_API_KEY` on untrusted fork returns a neutral skipped result, not a thrown dispatcher error.

#### Workflow Shape Tests (`tests/workflows/`)

Import workflow, invoke with stub agent returning canned structured responses conforming to Valibot schema. Assert non-LLM logic:

- Filtering by `minConfidence`
- Capping by `maxComments`
- Dedupe within judge output
- Skip conditions (draft, identical patch-ID)
- Trust gating for eslint/Prettier/tsc project-tool execution
- Lens parallelization uses bounded concurrency and all-settled behavior
- Failed lens produces `LensFailure` and does not drop successful lens findings
- Judge failure suppresses unjudged LLM findings when `review.judge.failOpen: false`
- Review lens tasks include read/grep/glob access rooted at `AGENT_WORKSPACE`, but no model-callable shell/network tools
- Stub lens finding that ignores obvious caller impact is weakened or dropped by the judge fixture

#### Snapshot Tests

Composed GHA outputs with recorded fixtures:

- Review body markdown (summary comment)
- Learning PR body (citation table)
- Fingerprint-wrapped inline comments

### Tier B — Evals (LLM-in-the-Loop)

Runs via `pnpm eval` — nightly schedule + before release tags. Requires API keys; costs money.

#### Fixture Structure

```
evals/fixtures/
├─ repos/
│  ├─ vulnerable-api/          # planted SQL injection (security lens)
│  ├─ missing-null-check/      # planted null deref (correctness lens)
│  ├─ duplicated-helper/       # missed existing helper / confusing local pattern (maintainability lens)
│  ├─ untested-feature/        # new code without tests (tests lens)
│  └─ stale-readme/            # code changed, docs not (docs lens)
└─ diffs/
   ├─ 001-vulnerable-api.patch
   ├─ 002-null-check.patch
   └─ ...
```

#### Eval Spec Shape

```typescript
{
  fixture: 'repos/vulnerable-api',
  prDiff: 'fixtures/diffs/001.patch',
  lens: 'security',
  expect: {
    mustContain: [
      {
        path: 'src/db/users.ts',
        pattern: /injection|parameterize/i,
        severity: 'error',
      },
    ],
    mustNotContain: [
      { path: 'src/utils/helpers.ts', reason: 'unrelated file' },
    ],
    maxComments: 5,
  },
}
```

#### Runner (`evals/runner.ts`)

1. Iterate eval specs
2. Invoke `flue run pr-review --input '{...}'` against fixture repo + diff
3. Score actual findings vs expected:
   - **Precision**: fraction of posted comments that match `mustContain`
   - **Recall**: fraction of `mustContain` items found
   - **False-positive rate**: comments matching `mustNotContain`
4. Compare against `evals/results/baseline.json`
5. Fail if any lens regresses by > configured threshold (default 10%)

#### Learning-Loop Evals (`evals/learning/`)

Replay recorded merged PRs with known human comments:

1. Run `flue run post-merge-learn --input '{...}'`
2. Assert proposed skill diffs match golden set
3. Verify guardrails: no code files modified, max proposals respected

#### Doc-Sync Evals (`evals/doc-sync/`)

Fixture PRs with documentation drift:

1. Assert docs lens emits `suggestion:` blocks
2. Verify suggestions target correct doc files and lines
3. Verify drift for untouched docs becomes summary-only, not an invalid inline suggestion

---

## Build Plan

### Phase 0 — Scaffold

**Objective**: Empty repo that builds and runs a stub workflow end-to-end.

| Step | Task |
|------|------|
| 0.1 | `flue init --target node` in repo root; note this only creates `flue.config.ts` |
| 0.2 | Wire `tsconfig.json`, `package.json` (pnpm), `pnpm-lock.yaml`, `biome.jsonc`, `vitest.config.ts`, and source-root `src/` |
| 0.3 | `src/app.ts` with `registerProvider('opencode', ...)` + `observe()` hook logging to JSON file for GHA artifact |
| 0.4 | `src/workflows/pr-review.ts` with a minimal `defineAgent` using `local({ cwd: process.env.AGENT_WORKSPACE ?? process.cwd() })` and a `defineWorkflow` returning `{ status: 'stub' }` |
| 0.5 | `src/workflows/post-merge-learn.ts` stub returning `{ status: 'stub' }` |
| 0.6 | Verify `flue run pr-review --input '{}'` works locally |

**Acceptance criteria**:

- [ ] `pnpm install` succeeds
- [ ] `pnpm test` runs (even if zero tests initially)
- [ ] `flue run pr-review --input '{}'` returns `{ status: 'stub' }`
- [ ] `flue run post-merge-learn --input '{}'` returns `{ status: 'stub' }`
- [ ] `flue build --target node` produces `dist/server.mjs`
- [ ] Provider registration does not throw with `OPENCODE_API_KEY` set

---

### Phase 1 — Shared Plumbing

**Objective**: All pure libraries with Tier A test coverage.

| Step | Task |
|------|------|
| 1.1 | `schemas.ts` — Valibot for `Finding`, `ReviewInput`, `LearningInput`, `AgentConfig`, `Proposal` |
| 1.2 | `lib/config.ts` — load `.github/agent.yml`, validate, merge defaults |
| 1.3 | `lib/diff.ts` — parse unified diff, extract touched files, per-file hunks, map file lines to GitHub diff targets, patch-ID hash (SHA256 of normalized diff) |
| 1.4 | `lib/state.ts` — parse/render sticky summary metadata containing patch-ID/head SHA/version |
| 1.5 | `lib/detectors.ts` — draft PR, linguist-generated, oversized, path-excluded, trusted-source detection |
| 1.6 | `lib/github.ts` — Octokit client factory, URL helpers, fingerprint hashing, gh-CLI shell helpers |

**Acceptance criteria**:

- [ ] `tests/lib/config.test.ts` — valid YAML loads; invalid rejected; defaults merged
- [ ] `tests/lib/config.test.ts` — rejects config where `learning.analyst` matches any reviewer or judge model
- [ ] `tests/lib/diff.test.ts` — known diffs parse to correct files/lines/sides; patch-ID stable across whitespace normalization
- [ ] `tests/lib/state.test.ts` — sticky summary metadata round-trips; malformed metadata returns no state
- [ ] `tests/lib/detectors.test.ts` — all skip conditions correctly detected from fixture metadata
- [ ] `tests/lib/detectors.test.ts` — trusted-source detection covers fork PR, first-time contributor, same-repo collaborator, and bot allowlist cases
- [ ] `tests/lib/github.test.ts` — fingerprint generation deterministic; URL parsing correct
- [ ] `tests/lib/schemas.test.ts` — Finding without `evidence` field fails validation; inline finding without `side` fails validation
- [ ] All Tier A tests green via `pnpm test`

---

### Phase 2 — Feature 1 MVP (Single Lens, No Judge)

**Objective**: End-to-end review with correctness lens only; posts real GitHub comments.

| Step | Task |
|------|------|
| 2.1 | `lib/tools.ts` — `postReview`, `fingerprintComment`, `readAgentConfig`, `fetchPRComments`, sticky summary update |
| 2.2 | `profiles/orchestrator.ts` — basic plan emission |
| 2.3 | `profiles/lens-correctness.ts` importing `skills/github-agent-pr-review-correctness/SKILL.md` with `with { type: 'skill' }` |
| 2.4 | `workflows/pr-review.ts` — orchestrator → correctness lens → post (no judge) |
| 2.5 | Manual smoke test against scratch PR in throwaway repo |
| 2.6 | Snapshot tests on composed review body |

**Acceptance criteria**:

- [ ] `flue run pr-review` against a test PR posts at least one inline comment with fingerprint marker
- [ ] Summary comment appears on the PR
- [ ] Draft PRs are skipped (no comments posted)
- [ ] Identical re-push (same patch-ID) skips re-review
- [ ] Patch-ID is read from and written to sticky summary metadata
- [ ] Snapshot test for review body matches recorded fixture
- [ ] Tool contract tests for `postReview` and `fingerprintComment` pass

---

### Phase 3 — Feature 1 Full

**Objective**: All five lenses, judge pass, deterministic pre-pass, initial evals.

| Step | Task |
|------|------|
| 3.1 | Add `lens-security`, `lens-maintainability`, `lens-tests`, `lens-docs` profiles + imported `github-agent-*` SKILL.md files |
| 3.2 | Parallelize lens execution with bounded concurrency, per-lens timeout, and all-settled `LensFailure` records |
| 3.3 | `profiles/judge.ts` + `skills/github-agent-judge/SKILL.md` — KEEP/WEAKEN/DROP logic |
| 3.4 | `lib/precheck.ts` — trusted-source gated eslint/Prettier/tsc and optional semgrep on touched JS/TS; parse to structured findings |
| 3.5 | First eval fixtures (2–3 per lens); wire `pnpm eval` runner |
| 3.6 | Oversized-PR file-group fallback |

**Acceptance criteria**:

- [ ] All five lenses run in parallel on a multi-file test PR
- [ ] Failed or timed-out lens appears as `LensFailure` in summary while successful lens findings continue
- [ ] Judge pass filters ungrounded findings (test with stub returning hallucinated finding → dropped)
- [ ] Judge failure suppresses unjudged LLM findings when `review.judge.failOpen: false`
- [ ] `maxComments` cap enforced (test with 30 stub findings → only 20 posted)
- [ ] eslint/Prettier/tsc findings appear in review without LLM involvement for trusted PRs
- [ ] eslint/Prettier/tsc are skipped for untrusted fork PR fixtures
- [ ] Maintainability lens does not emit findings for formatter-owned style issues already covered by Prettier/eslint fixtures
- [ ] Lens task prompt includes an impact-sweep instruction and read/grep/glob tool access scoped to `AGENT_WORKSPACE`
- [ ] Docs lens emits `suggestion:` blocks only on changed doc lines and summary-only findings otherwise
- [ ] Oversized PR (> 800 LOC) triggers file-group split; judge still sees all findings
- [ ] At least 2 eval specs per lens; `pnpm eval` runs and produces scores
- [ ] `evals/results/baseline.json` committed with initial scores

---

### Phase 4 — Feature 2 (Learning Loop)

**Objective**: Post-merge classification and auto-PR for skill/AGENTS.md updates.

| Step | Task |
|------|------|
| 4.1 | `profiles/learning-analyst.ts` + `skills/github-agent-comment-triage/SKILL.md` |
| 4.2 | `workflows/post-merge-learn.ts` — fetch → classify → aggregate → propose |
| 4.3 | `lib/tools.ts` add `openLearningPR` — branch, commit, PR with citation table |
| 4.4 | Learning-loop evals with replayed real PRs |

**Acceptance criteria**:

- [ ] Merged PR with human inline comments triggers `post-merge-learn`
- [ ] `missed_by_ai` comment produces `.agents/skills/pr-review-<lens>/rules.md` diff
- [ ] `team_preference` comment produces `AGENTS.md` append under `## Team Conventions (learned)`
- [ ] `false_positive_on_ai` comment produces `Do not flag:` bullet in `.agents/skills/pr-review-<lens>/rules.md`
- [ ] Learning PR has branch `github-agent/learnings-from-pr-<n>`, label `agent-learning`, citation table in body
- [ ] Guardrails enforced: code files rejected, `maxProposals` capped, `allowUpdates` respected
- [ ] Learning analyst uses different model than all reviewer models
- [ ] Learning eval: replayed PR produces golden skill diffs

---

### Phase 5 — Ship v0.1.0

**Objective**: Publishable reusable GitHub Action with documentation.

| Step | Task |
|------|------|
| 5.1 | `action.yml` composite action |
| 5.2 | `scripts/run.ts` (compiled to committed `scripts/run.mjs`) — event dispatcher that spawns action-local `flue run` with `--root $AGENT_ACTION_PATH` |
| 5.3 | `examples/consumer-workflow.yml` |
| 5.4 | `README.md` — quickstart, per-lens customization, safety notes |
| 5.5 | `AGENTS.md` — dogfooding rules for this repo |
| 5.6 | Release artifact check: build `dist/server.mjs` and `scripts/run.mjs`, verify both are present with `pnpm-lock.yaml` |
| 5.7 | Tag `v0.1.0`, publish |

**Acceptance criteria**:

- [ ] `action.yml` runs successfully when referenced from external repo
- [ ] `action.yml` uses Corepack + `pnpm install --prod --frozen-lockfile` in `github.action_path`
- [ ] Review job runs with `contents: read` and learning job runs separately with `contents: write`
- [ ] `scripts/run.ts` uses `AGENT_WORKSPACE` as the consumer repo root and `AGENT_ACTION_PATH` for action code
- [ ] Release tag contains compiled `scripts/run.mjs` and `dist/server.mjs`; external repo does not run TypeScript compilation
- [ ] Event dispatcher correctly routes open/sync → review, merged close → learn
- [ ] `examples/consumer-workflow.yml` copy-paste works with only `OPENCODE_API_KEY` secret added
- [ ] README covers: installation, config reference, lens customization, learning loop, safety guardrails
- [ ] `AGENTS.md` present and referenced by profiles
- [ ] All Tier A tests green
- [ ] Tier B evals run without regression from baseline
- [ ] Git tag `v0.1.0` created

---

## Design Decisions Appendix

This section documents the research and industry evidence behind key architectural choices.

### Whole-Diff-in-Context (Not Chunking)

**Decision**: Every lens subagent receives the full PR diff, not a slice. Chunking activates only for oversized PRs (> 800 LOC / 30 files) via file-group splitting.

**Evidence**:

| Source | Finding | URL |
|--------|---------|-----|
| Cursor Bugbot | Resolution rate improved from 52% to 70%+ after moving to a single agentic context away from fixed per-pass scoping | https://cursor.com/blog/building-bugbot |
| AACR-Bench (arXiv 2601.19494) | Agentic review methods improve with repo-level context; non-agentic methods degrade as context grows | https://arxiv.org/html/2601.19494v1 |
| SWR-Bench (arXiv 2509.01494) | Median PR is ~180 LOC / ~6.5 files — most PRs fit comfortably in context without chunking | https://arxiv.org/html/2509.01494v1 |
| Cubic | "Full repository context" as the standard for complex codebases; validates lens fan-out with shared context | https://www.cubic.dev/blog/full-repository-context-the-ai-code-review-standard-that-complex-codebases-demand |

**Rationale**: Chunking loses cross-file dependencies (e.g., interface change in file A breaks caller in file B). Agentic tool use (read, grep, glob) lets lenses pull additional context from the full `AGENT_WORKSPACE` checkout on demand without pre-splitting the diff.

### Lens Fan-Out (Parallel Specialized Subagents)

**Decision**: Five specialized lenses run in parallel with bounded concurrency and all-settled failure handling, each with its own model tier and skill file.

**Evidence**:

| Source | Finding | URL |
|--------|---------|-----|
| CodeRabbit architecture | Plan-then-delegate pattern: orchestrator plans, specialized agents execute in parallel | https://theaiengineer.substack.com/p/how-coderabbit-actually-works |
| GitHub Copilot Code Review | Migrated to agentic tool-calling architecture in March 2026 | https://github.blog/changelog/2026-03-05-copilot-code-review-now-runs-on-an-agentic-architecture/ |
| Ellipsis | Parallel Comment Generators with domain-specific prompts | https://www.ellipsis.dev/blog/how-we-built-ellipsis |

**Rationale**: Different review concerns (security vs maintainability vs docs) benefit from specialized prompts and model tiers. Parallel execution keeps latency bounded, while per-lens timeouts and all-settled handling prevent one failed lens from erasing useful results. Frontier models (glm-4.6) reserved for high-stakes lenses (security, correctness); cheaper models for maintainability/tests.

### Workflow-as-Code Orchestration

**Decision**: Borrow the dynamic workflow design pattern, implemented in Flue: TypeScript workflows own control flow and LLM agents act as bounded workers.

**Rationale**: The action needs deterministic behavior around GitHub permissions, posting, dedupe, learning proposals, and failure modes. Keeping those choices in TypeScript makes them reviewable and testable. Agents still provide the judgment-heavy parts, but every agent output crosses a schema boundary before it can affect GitHub state.

This is intentionally not a Claude Workflow dependency. The borrowed pattern is the shape:

1. Scripted workflow loads context and decides branches.
2. Agents perform bounded semantic work.
3. Typed reducers aggregate results.
4. Deterministic tools mutate external state.

### Judge Pass (Separate Critique Model)

**Decision**: A dedicated judge agent (frontier model, on by default) evaluates all lens findings with KEEP/WEAKEN/DROP before posting.

**Evidence**:

| Source | Finding | URL |
|--------|---------|-----|
| CodeRabbit | Uses a separate judge/critique model to filter findings before posting | https://theaiengineer.substack.com/p/how-coderabbit-actually-works |
| Ellipsis | Evidence-based hallucination filter drops ungrounded comments | https://www.ellipsis.dev/blog/how-we-built-ellipsis |
| SWR-Bench (arXiv 2509.01494) | Current SOTA < 20% F1 on PR review; false positives are the primary bottleneck | https://arxiv.org/html/2509.01494v1 |

**Rationale**: Raw LLM findings have high false-positive rates. A judge pass with explicit evidence requirements (`evidence` field mandatory on every finding) and grounding verification dramatically reduces noise. Separating judge from lens agents prevents self-confirmation bias.

### Deterministic Pre-Pass (No LLM)

**Decision**: Run eslint, Prettier checks, and tsc on touched JS/TS files before any LLM call only when the PR source is trusted. Semgrep is optional/default off. Skip LLM entirely for draft/trivial/generated-only PRs.

**Evidence**:

| Source | Finding | URL |
|--------|---------|-----|
| SWR-Bench (arXiv 2509.01494) | False positives dominate review quality metrics — deterministic tools have near-zero FP rate for syntax/type errors | https://arxiv.org/html/2509.01494v1 |
| Industry practice | GitHub Copilot Code Review combines static analysis with agentic review | https://github.blog/changelog/2026-03-05-copilot-code-review-now-runs-on-an-agentic-architecture/ |

**Rationale**: LLM tokens are expensive and slow. Deterministic tools catch objective errors (formatting, type mismatches, lint violations) with high precision, but repo-controlled JS/TS tooling can execute code through project configuration and plugins. v0.1 therefore gates eslint/Prettier/tsc behind trusted-source detection. The LLM focuses on semantic issues that require reasoning, while skip conditions prevent wasted spend on non-reviewable PRs.

### Maintainability Lens (Not Formatter Style)

**Decision**: Replace the former `style` lens with a `maintainability` lens. Formatting and lint-style issues are deterministic pre-pass responsibilities, not LLM review responsibilities.

**Rationale**: Prettier and eslint are better than an LLM at formatting, import ordering, whitespace, quotes, semicolons, and rule-backed style. The maintainability lens should spend model budget on judgment-based concerns that require repo context: unclear names, surprising ownership boundaries, duplicated helpers, inconsistent APIs, violations of team conventions, or changes that make callers/tests harder to reason about.

### Learning Loop with Guardrails

**Decision**: Post-merge learning auto-opens PRs proposing skill/AGENTS.md updates immediately after merge. Path allowlist, max proposals, collaborator-only signal mining, and analyst model separation keep the loop bounded. Delayed queues are deferred to v0.2.

**Evidence**:

| Source | Finding | URL |
|--------|---------|-----|
| CodeRabbit Learnings | Learning rules require human approval before activation; delayed rule activation is a useful future enhancement | https://docs.coderabbit.ai/knowledge-base/learnings |
| OEP poisoning (arXiv 2605.18930) | Rule extraction from untrusted PR authors is a real attack surface — poisoned rules persist in agent memory | https://arxiv.org/html/2605.18930 |
| Recursive self-training collapse (arXiv 2606.28438) | Reviewer and learning-analyst must use different models to avoid collapse | https://arxiv.org/html/2606.28438v1 |

**Rationale**: Learning from human feedback is high-value but high-risk. Guardrails:

1. **Never auto-merge** — learning PRs require human review
2. **Path allowlist** — only skill files and AGENTS.md modifiable
3. **Analyst model separation** — different model family avoids self-reinforcing blind spots
4. **Path-scoped rules** — default to file glob of source comment, not global (limits blast radius of bad rules)
5. **No dedupe in v0.1** — humans catch duplicate proposals during learning PR review

### Doc-Sync as a Lens

**Decision**: Documentation sync is implemented as the `docs` lens within the review pipeline, not a separate workflow.

**Evidence**:

| Source | Finding | URL |
|--------|---------|-----|
| peterj/docpr | Cleanest reference implementation for doc-sync via inline suggestions on PRs | https://github.com/peterj/docpr |

**Rationale**: Doc drift is a review concern — code changed but README/API docs did not. Running it as a lens shares the same pipeline infrastructure (orchestrator plan, judge pass, fingerprint dedupe, posting). Emits GitHub-native `suggestion:` blocks for one-click accept only when GitHub can legally attach the suggestion to a changed documentation line; otherwise, posts a summary-only documentation finding.

Docs stays a lens, not a separate v0.1 workflow, because it needs the same PR diff, repo-context tools, judge pass, and posting safeguards as other semantic review concerns. It does not directly commit docs.

### Fingerprint-Based Dedupe

**Decision**: Every agent comment includes `<!-- github-agent:v1:hash=<sha256> -->` marker. The sticky summary includes hidden JSON metadata with the normalized patch-ID so identical diffs can be skipped.

**Rationale**: Prevents duplicate comments on re-push. Enables learning loop to distinguish AI comments from human comments. Version prefix (`v1`) allows marker format evolution.

### Model Tier Strategy

| Role | Model | Rationale |
|------|-------|-----------|
| Orchestrator | kimi-k2 (cheap) | Planning only; speed and cost matter |
| Security lens | glm-4.6 (frontier) | High-stakes; precision critical |
| Correctness lens | glm-4.6 (frontier) | Bug detection requires strong reasoning |
| Maintainability lens | kimi-k2 (cheap) | Judgment-based repo conventions and readability, not formatter/linter style |
| Tests lens | kimi-k2 (cheap) | Pattern-matching task |
| Docs lens | kimi-k2 (cheap) | Documentation drift triage; suggestions are constrained by changed doc lines |
| Judge | glm-4.6 (frontier) | Must catch hallucinations across all lenses |
| Learning analyst | qwen3-coder (different family) | Classification task; must differ from every reviewer and judge model |

All models accessed via OpenCode Zen gateway. Consumer can override any role in `.github/agent.yml`.

---

## Open Items / v0.2+ Backlog

| Item | Description | Priority |
|------|-------------|----------|
| Non-JS deterministic pre-pass | Config-declared hook: command + SARIF parser for Python, Go, Rust, etc. | High |
| Repo dependency graph pre-indexing | Greptile/Cubic-style cross-file context index for smarter lens tool use | High |
| Confidence calibration study | Measure confidence vs actual precision/recall on real merged-PR corpus | Medium |
| Delayed learning approval queue | Queue learning proposals for N days before opening a PR; requires durable queue branch or external store plus scheduled drain workflow | Medium |
| Learning-proposal dedupe | Detect and merge duplicate rules across historical learning PRs | Medium |
| Streaming inline comments | Post comments as they are validated rather than batch-at-end | Low |
| Automated rule pruning | Suppress learned rules with zero hit rate after N months | Low |
| Multi-provider failover | If primary provider fails, fall back to configured secondary | Low |
| Review analytics dashboard | Aggregate lens performance, FP rates, learning loop hit rate over time | Low |
| Custom lens registration | Consumer-defined lenses via `.agents/skills/pr-review-custom/` | Medium |
| Rate limiting / cost caps | Per-repo monthly token budget with graceful degradation | Medium |
| Monorepo-aware grouping | Improved oversized-PR grouping using workspace/package boundaries | Medium |
| Privileged fork-PR review | Support fork PR review with secrets using a hardened design that never checks out untrusted code in a privileged context | High |

---

*Document version: 001 — MVP scope for v0.1.0*
*Last updated: 2026-07-04*
