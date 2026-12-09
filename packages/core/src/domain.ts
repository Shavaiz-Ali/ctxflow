import { z } from "zod";

export const id = z.uuid();
export const recordVersion = 3;
const persistedVersion = z.literal([1, 2, recordVersion]);
// Fixed-width UTC timestamps also sort chronologically as SQLite TEXT.
export const timestamp = z.iso
  .datetime()
  .refine(
    (value) =>
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString() === value,
    "Use a UTC ISO timestamp with millisecond precision",
  );
export const now = () => new Date().toISOString();

export const projectSchema = z.strictObject({
  id,
  name: z.string().min(1),
  rootPath: z.string().min(1),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const agentProviderSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  displayName: z.string().min(1),
  capabilities: z.strictObject({
    mcp: z.boolean(),
    lifecycleHooks: z.boolean(),
    sessionCapture: z.boolean(),
    liveSync: z.boolean(),
  }),
});

export const agentSessionSchema = z
  .strictObject({
    id,
    projectId: id,
    providerId: agentProviderSchema.shape.id,
    externalSessionId: z.string().min(1).nullable(),
    startingBranchId: id.nullable().default(null),
    worktreeId: id.nullable().default(null),
    lastActivityAt: timestamp.nullable().default(null),
    startedAt: timestamp,
    endedAt: timestamp.nullable(),
    status: z.enum(["active", "ended"]),
  })
  .refine(
    (session) =>
      session.status === "active"
        ? session.endedAt === null
        : session.endedAt !== null && session.endedAt >= session.startedAt,
    "Session end time must match its status and follow its start time",
  );

export const categorySchema = z.enum([
  "decision",
  "task",
  "constraint",
  "progress",
  "file_change",
  "issue",
  "handoff_note",
]);

export const attributionFields = {
  branchId: id.nullable().default(null),
  worktreeId: id.nullable().default(null),
  branchNameAtEvent: z.string().min(1).nullable().default(null),
  commitShaAtEvent: z
    .string()
    .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
    .nullable()
    .default(null),
  scope: z.enum(["project", "branch", "session"]).nullable().default(null),
};
export const attributionSchema = z.strictObject(attributionFields);
export type Attribution = z.output<typeof attributionSchema>;

export const branchSelectorSchema = z.string().trim().min(1).max(1024);
export const providerIdSchema = agentProviderSchema.shape.id.max(64);
export const captureMetadataSchema = z.strictObject({
  source: providerIdSchema,
  provider: providerIdSchema.nullable(),
  observedBranch: branchSelectorSchema.nullable(),
  observedCommit: attributionFields.commitShaAtEvent,
  branchOverride: z.boolean(),
  verification: z.enum(["reported", "observed"]),
});
export const captureInputSchema = z.strictObject({
  category: categorySchema,
  content: z.string().trim().min(1).max(8192),
  source: providerIdSchema.optional(),
  sourceReference: z.string().trim().min(1).max(2048).optional(),
  sessionId: id.optional(),
  branch: branchSelectorSchema.optional(),
  scope: z.enum(["project", "branch", "session"]).optional(),
  taskState: z.enum(["pending", "completed"]).optional(),
});
export const snapshotOptionsSchema = z.strictObject({
  branch: branchSelectorSchema.optional(),
});
export const handoffOptionsSchema = snapshotOptionsSchema.extend({
  targetProvider: providerIdSchema.optional(),
  sessionId: id.optional(),
});
export const resumeOptionsSchema = snapshotOptionsSchema.extend({
  handoffId: id.optional(),
});

export const contextInputSchema = z.strictObject({
  capture: captureMetadataSchema.nullable().default(null),
  ...attributionFields,
  taskState: z.enum(["pending", "completed"]).nullable().default(null),
  projectId: id,
  sessionId: id.nullable().default(null),
  category: categorySchema,
  content: z.string().trim().min(1).max(64_000),
  sourceReference: z.string().trim().min(1).max(2_048).nullable().default(null),
});

export const contextEntrySchema = contextInputSchema.extend({
  id,
  createdAt: timestamp,
  updatedAt: timestamp,
  schemaVersion: persistedVersion,
});

const eventFields = {
  ...attributionFields,
  id,
  projectId: id,
  sessionId: id.nullable(),
  timestamp,
  schemaVersion: persistedVersion,
};

// The event name is the discriminator for the corresponding payload schema.
export const contextEventSchema = z.discriminatedUnion("eventType", [
  z.strictObject({
    ...eventFields,
    eventType: z.literal("project.registered"),
    payload: z.strictObject({ projectId: id }),
  }),
  z.strictObject({
    ...eventFields,
    eventType: z.literal("session.started"),
    payload: z.strictObject({ sessionId: id }),
  }),
  z.strictObject({
    ...eventFields,
    eventType: z.literal("session.ended"),
    payload: z.strictObject({ sessionId: id }),
  }),
  z.strictObject({
    ...eventFields,
    eventType: z.literal("context.created"),
    payload: z.strictObject({ contextEntryId: id }),
  }),
  z.strictObject({
    ...eventFields,
    eventType: z.literal("context.updated"),
    payload: z.strictObject({ contextEntryId: id }),
  }),
  z.strictObject({
    ...eventFields,
    eventType: z.literal("context.deleted"),
    payload: z.strictObject({ contextEntryId: id }),
  }),
  z.strictObject({
    ...eventFields,
    eventType: z.literal("snapshot.created"),
    payload: z.strictObject({ snapshotId: id }),
  }),
  z.strictObject({
    ...eventFields,
    eventType: z.literal("handoff.created"),
    payload: z.strictObject({ handoffId: id }),
  }),
]);

export const snapshotDetailsSchema = z.strictObject({
  branchId: id.nullable(),
  branchName: branchSelectorSchema.nullable(),
  commitSha: attributionFields.commitShaAtEvent,
  eventRanges: z
    .array(
      z.strictObject({
        branchId: id.nullable(),
        first: z.number().int().positive(),
        last: z.number().int().positive(),
      }),
    )
    .max(2),
  lastActivityAt: timestamp.nullable(),
  lastActiveAgent: providerIdSchema.nullable(),
  moreEntries: z.boolean(),
});

export const snapshotSchema = z
  .strictObject({
    id,
    projectId: id,
    contextEntryIds: z.array(id),
    details: snapshotDetailsSchema.optional(),
    createdAt: timestamp,
    schemaVersion: persistedVersion,
  })
  .refine(
    (snapshot) =>
      new Set(snapshot.contextEntryIds).size ===
      snapshot.contextEntryIds.length,
    "A snapshot cannot contain the same entry twice",
  );

export const handoffSchema = z.strictObject({
  id,
  projectId: id,
  sourceSessionId: id.nullable(),
  details: z
    .strictObject({
      branchId: id.nullable(),
      sourceProvider: providerIdSchema.nullable(),
      targetProvider: providerIdSchema.nullable(),
    })
    .optional(),
  destinationSessionId: id.nullable(),
  snapshotId: id,
  createdAt: timestamp,
  status: z.enum(["pending", "completed", "cancelled"]),
});

export const contextFilterFields = {
  category: categorySchema.optional(),
  sessionId: id.optional(),
  branchId: id.nullable().optional(),
  includeShared: z.boolean().optional(),
  from: timestamp.optional(),
  to: timestamp.optional(),
  keyword: z.string().trim().min(1).max(250).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
};
export const contextFilterSchema = z
  .strictObject(contextFilterFields)
  .refine(({ from, to }) => !from || !to || from <= to, {
    path: ["to"],
    message: "The end time must follow the start time",
  });

export type Project = z.infer<typeof projectSchema>;
export type AgentProvider = z.infer<typeof agentProviderSchema>;
export type AgentSession = z.input<typeof agentSessionSchema>;
export type ContextCategory = z.infer<typeof categorySchema>;
export type ContextInput = z.input<typeof contextInputSchema>;
export type ContextEntry = z.infer<typeof contextEntrySchema>;
export type ContextEvent = z.infer<typeof contextEventSchema>;
export type ContextSnapshot = z.infer<typeof snapshotSchema>;
export type Handoff = z.infer<typeof handoffSchema>;
export type ContextFilters = z.input<typeof contextFilterSchema>;
export type ValidatedContextFilters = z.output<typeof contextFilterSchema>;
