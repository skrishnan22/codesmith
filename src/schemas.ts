import { z } from 'zod';

export const ReviewLensSchema = z.enum(['security', 'correctness', 'maintainability', 'tests', 'docs']);

export const InlineTargetSchema = z.object({
  path: z.string(),
  line: z.number().int().min(1),
  side: z.enum(['LEFT', 'RIGHT']),
  startLine: z.number().int().min(1).optional(),
  startSide: z.enum(['LEFT', 'RIGHT']).optional(),
});

export const SummaryTargetSchema = z.object({
  summaryOnly: z.literal(true),
  path: z.string().optional(),
});

export const FindingSchema = z.object({
  target: z.union([InlineTargetSchema, SummaryTargetSchema]),
  severity: z.enum(['error', 'warning', 'info', 'suggestion']),
  title: z.string().min(1),
  body: z.string().min(1),
  confidence: z.number().min(0).max(1),
  evidence: z.string().min(1),
  lens: ReviewLensSchema,
  suggestion: z.string().optional(),
});

export const AgentConfigSchema = z.object({
  model: z.object({
    orchestrator: z.string(),
    judge: z.string(),
    perLens: z.object({
      security: z.string(),
      correctness: z.string(),
      maintainability: z.string(),
      tests: z.string(),
      docs: z.string(),
    }),
  }),
  providers: z.record(z.string(), z.object({ baseUrl: z.string(), apiKeyEnv: z.string() })).optional(),
  review: z.object({
    enabled: z.boolean(),
    lenses: z.array(ReviewLensSchema),
    minConfidence: z.number().min(0).max(1),
    maxComments: z.number().int().min(0),
    maxConcurrentLensTasks: z.number().int().min(1),
    lensTimeoutMs: z.number().int().min(1),
    paths: z.object({
      include: z.array(z.string()),
      exclude: z.array(z.string()),
    }),
    respectLinguistGenerated: z.boolean(),
    event: z.enum(['COMMENT', 'REQUEST_CHANGES']),
    judge: z.object({
      enabled: z.boolean(),
      failOpen: z.boolean(),
    }),
    oversized: z.object({
      threshold: z.object({
        loc: z.number().int().min(1),
        files: z.number().int().min(1),
      }),
      strategy: z.literal('file-group'),
    }),
    precheck: z.object({
      js: z.object({
        eslint: z.boolean(),
        prettier: z.boolean(),
        tsc: z.boolean(),
        semgrep: z.boolean(),
      }),
    }),
  }),
  trust: z.object({
    trustedSource: z.literal('same-repo-collaborator'),
    runProjectToolsForUntrusted: z.boolean(),
    allowedBots: z.array(z.string()),
  }),
  learning: z.object({
    enabled: z.boolean(),
    minSignalConfidence: z.number().min(0).max(1),
    maxProposals: z.number().int().min(0),
    scope: z.enum(['global', 'path', 'file']),
    analyst: z.string(),
    prLabel: z.string(),
    allowUpdates: z.array(z.string()),
  }),
  docs: z.object({
    include: z.array(z.string()),
    onlyIfDocInPR: z.boolean(),
  }),
});

export type ReviewLens = z.infer<typeof ReviewLensSchema>;
export type Finding = z.infer<typeof FindingSchema>;
export type AgentConfig = z.infer<typeof AgentConfigSchema>;
