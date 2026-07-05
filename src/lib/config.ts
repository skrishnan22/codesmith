import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { AgentConfigSchema, ReviewLensSchema, type AgentConfig } from '../schemas.js';

export const DEFAULT_CONFIG: AgentConfig = {
  model: {
    orchestrator: 'opencode/moonshotai/kimi-k2',
    judge: 'opencode/zai-org/glm-4.6',
    perLens: {
      security: 'opencode/zai-org/glm-4.6',
      correctness: 'opencode/zai-org/glm-4.6',
      maintainability: 'opencode/moonshotai/kimi-k2',
      tests: 'opencode/moonshotai/kimi-k2',
      docs: 'opencode/moonshotai/kimi-k2',
    },
  },
  review: {
    enabled: true,
    lenses: ['security', 'correctness', 'maintainability', 'tests', 'docs'],
    minConfidence: 0.7,
    maxComments: 20,
    maxConcurrentLensTasks: 5,
    lensTimeoutMs: 180_000,
    paths: {
      include: ['**/*'],
      exclude: ['dist/**', 'vendor/**', '**/*.snap', '**/__generated__/**'],
    },
    respectLinguistGenerated: true,
    event: 'COMMENT',
    judge: {
      enabled: true,
      failOpen: false,
    },
    oversized: {
      threshold: { loc: 800, files: 30 },
      strategy: 'file-group',
    },
    precheck: {
      js: {
        eslint: true,
        prettier: true,
        tsc: true,
        semgrep: false,
      },
    },
  },
  trust: {
    trustedSource: 'same-repo-collaborator',
    runProjectToolsForUntrusted: false,
    allowedBots: [],
  },
  learning: {
    enabled: true,
    minSignalConfidence: 0.8,
    maxProposals: 10,
    scope: 'path',
    analyst: 'opencode/qwen/qwen3-coder',
    prLabel: 'agent-learning',
    allowUpdates: ['.agents/skills/**', 'AGENTS.md', 'CLAUDE.md'],
  },
  docs: {
    include: ['README.md', 'docs/**/*.md', 'AGENTS.md', 'CLAUDE.md'],
    onlyIfDocInPR: false,
  },
};

const ConfigOverrideSchema = z
  .object({
    model: z
      .object({
        orchestrator: z.string().optional(),
        judge: z.string().optional(),
        perLens: z
          .object({
            security: z.string().optional(),
            correctness: z.string().optional(),
            maintainability: z.string().optional(),
            tests: z.string().optional(),
            docs: z.string().optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    providers: z.record(z.string(), z.object({ baseUrl: z.string(), apiKeyEnv: z.string() })).optional(),
    review: z
      .object({
        enabled: z.boolean().optional(),
        lenses: z.array(ReviewLensSchema).optional(),
        minConfidence: z.number().min(0).max(1).optional(),
        maxComments: z.number().int().min(0).optional(),
        maxConcurrentLensTasks: z.number().int().min(1).optional(),
        lensTimeoutMs: z.number().int().min(1).optional(),
        paths: z
          .object({
            include: z.array(z.string()).optional(),
            exclude: z.array(z.string()).optional(),
          })
          .strict()
          .optional(),
        respectLinguistGenerated: z.boolean().optional(),
        event: z.enum(['COMMENT', 'REQUEST_CHANGES']).optional(),
        judge: z
          .object({
            enabled: z.boolean().optional(),
            failOpen: z.boolean().optional(),
          })
          .strict()
          .optional(),
        oversized: z
          .object({
            threshold: z
              .object({
                loc: z.number().int().min(1).optional(),
                files: z.number().int().min(1).optional(),
              })
              .strict()
              .optional(),
            strategy: z.literal('file-group').optional(),
          })
          .strict()
          .optional(),
        precheck: z
          .object({
            js: z
              .object({
                eslint: z.boolean().optional(),
                prettier: z.boolean().optional(),
                tsc: z.boolean().optional(),
                semgrep: z.boolean().optional(),
              })
              .strict()
              .optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    trust: z
      .object({
        trustedSource: z.literal('same-repo-collaborator').optional(),
        runProjectToolsForUntrusted: z.boolean().optional(),
        allowedBots: z.array(z.string()).optional(),
      })
      .strict()
      .optional(),
    learning: z
      .object({
        enabled: z.boolean().optional(),
        minSignalConfidence: z.number().min(0).max(1).optional(),
        maxProposals: z.number().int().min(0).optional(),
        scope: z.enum(['global', 'path', 'file']).optional(),
        analyst: z.string().optional(),
        prLabel: z.string().optional(),
        allowUpdates: z.array(z.string()).optional(),
      })
      .strict()
      .optional(),
    docs: z
      .object({
        include: z.array(z.string()).optional(),
        onlyIfDocInPR: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

type ConfigOverride = z.infer<typeof ConfigOverrideSchema>;

export function loadConfigFromString(source: string): AgentConfig {
  const rawConfig = parseYaml(source) ?? {};
  const override = ConfigOverrideSchema.parse(rawConfig);
  const config = AgentConfigSchema.parse(applyConfigOverride(DEFAULT_CONFIG, override));
  assertModelSeparation(config);
  return config;
}

function applyConfigOverride(base: AgentConfig, override: ConfigOverride): AgentConfig {
  return {
    model: {
      orchestrator: override.model?.orchestrator ?? base.model.orchestrator,
      judge: override.model?.judge ?? base.model.judge,
      perLens: {
        security: override.model?.perLens?.security ?? base.model.perLens.security,
        correctness: override.model?.perLens?.correctness ?? base.model.perLens.correctness,
        maintainability: override.model?.perLens?.maintainability ?? base.model.perLens.maintainability,
        tests: override.model?.perLens?.tests ?? base.model.perLens.tests,
        docs: override.model?.perLens?.docs ?? base.model.perLens.docs,
      },
    },
    ...(override.providers !== undefined ? { providers: override.providers } : {}),
    review: {
      enabled: override.review?.enabled ?? base.review.enabled,
      lenses: override.review?.lenses ?? base.review.lenses,
      minConfidence: override.review?.minConfidence ?? base.review.minConfidence,
      maxComments: override.review?.maxComments ?? base.review.maxComments,
      maxConcurrentLensTasks: override.review?.maxConcurrentLensTasks ?? base.review.maxConcurrentLensTasks,
      lensTimeoutMs: override.review?.lensTimeoutMs ?? base.review.lensTimeoutMs,
      paths: {
        include: override.review?.paths?.include ?? base.review.paths.include,
        exclude: override.review?.paths?.exclude ?? base.review.paths.exclude,
      },
      respectLinguistGenerated: override.review?.respectLinguistGenerated ?? base.review.respectLinguistGenerated,
      event: override.review?.event ?? base.review.event,
      judge: {
        enabled: override.review?.judge?.enabled ?? base.review.judge.enabled,
        failOpen: override.review?.judge?.failOpen ?? base.review.judge.failOpen,
      },
      oversized: {
        threshold: {
          loc: override.review?.oversized?.threshold?.loc ?? base.review.oversized.threshold.loc,
          files: override.review?.oversized?.threshold?.files ?? base.review.oversized.threshold.files,
        },
        strategy: override.review?.oversized?.strategy ?? base.review.oversized.strategy,
      },
      precheck: {
        js: {
          eslint: override.review?.precheck?.js?.eslint ?? base.review.precheck.js.eslint,
          prettier: override.review?.precheck?.js?.prettier ?? base.review.precheck.js.prettier,
          tsc: override.review?.precheck?.js?.tsc ?? base.review.precheck.js.tsc,
          semgrep: override.review?.precheck?.js?.semgrep ?? base.review.precheck.js.semgrep,
        },
      },
    },
    trust: {
      trustedSource: override.trust?.trustedSource ?? base.trust.trustedSource,
      runProjectToolsForUntrusted: override.trust?.runProjectToolsForUntrusted ?? base.trust.runProjectToolsForUntrusted,
      allowedBots: override.trust?.allowedBots ?? base.trust.allowedBots,
    },
    learning: {
      enabled: override.learning?.enabled ?? base.learning.enabled,
      minSignalConfidence: override.learning?.minSignalConfidence ?? base.learning.minSignalConfidence,
      maxProposals: override.learning?.maxProposals ?? base.learning.maxProposals,
      scope: override.learning?.scope ?? base.learning.scope,
      analyst: override.learning?.analyst ?? base.learning.analyst,
      prLabel: override.learning?.prLabel ?? base.learning.prLabel,
      allowUpdates: override.learning?.allowUpdates ?? base.learning.allowUpdates,
    },
    docs: {
      include: override.docs?.include ?? base.docs.include,
      onlyIfDocInPR: override.docs?.onlyIfDocInPR ?? base.docs.onlyIfDocInPR,
    },
  };
}

function assertModelSeparation(config: AgentConfig): void {
  const reviewerModels = new Set<string>([
    config.model.orchestrator,
    config.model.judge,
    ...Object.values(config.model.perLens),
  ]);

  if (reviewerModels.has(config.learning.analyst)) {
    throw new Error('learning.analyst must differ from all reviewer and judge models');
  }
}
