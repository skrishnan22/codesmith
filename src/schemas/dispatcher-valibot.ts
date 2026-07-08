import * as v from 'valibot';

/** Valibot mirror of WorkflowInputSchema for Flue workflow registration. */
export const WorkflowInputValibotSchema = v.object({
  eventName: v.string(),
  action: v.nullable(v.string()),
  mode: v.picklist(['auto', 'review', 'learn', 'docs']),
  repository: v.object({
    owner: v.string(),
    repo: v.string(),
    fullName: v.string(),
  }),
  pullRequest: v.object({
    number: v.pipe(v.number(), v.integer(), v.minValue(1)),
    draft: v.boolean(),
    merged: v.boolean(),
    headSha: v.string(),
    baseSha: v.nullable(v.string()),
    headRepo: v.nullable(v.string()),
    baseRepo: v.nullable(v.string()),
    authorAssociation: v.nullable(v.string()),
    userLogin: v.nullable(v.string()),
  }),
  workspace: v.string(),
  actionPath: v.string(),
  configPath: v.string(),
});
