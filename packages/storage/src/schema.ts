import type {
  ContextEntry,
  ContextEvent,
  ContextSnapshot,
  Handoff,
} from "@ctxflow/core";
import {
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const projects = sqliteTable("projects", {
  gitCommonDir: text("git_common_dir"),
  id: text().primaryKey().notNull(),
  name: text().notNull(),
  rootPath: text("root_path").notNull().unique(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sessions = sqliteTable(
  "agent_sessions",
  {
    id: text().primaryKey().notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    providerId: text("provider_id").notNull(),
    externalSessionId: text("external_session_id"),
    startingBranchId: text("starting_branch_id"),
    worktreeId: text("worktree_id"),
    lastActivityAt: text("last_activity_at"),
    startedAt: text("started_at").notNull(),
    endedAt: text("ended_at"),
    status: text({ enum: ["active", "ended"] }).notNull(),
  },
  (t) => [
    uniqueIndex("sessions_project_id").on(t.projectId, t.id),
    uniqueIndex("sessions_external_id").on(
      t.projectId,
      t.providerId,
      t.externalSessionId,
    ),
  ],
);

function attributionColumns() {
  return {
    branchId: text("branch_id"),
    worktreeId: text("worktree_id"),
    branchNameAtEvent: text("branch_name_at_event"),
    commitShaAtEvent: text("commit_sha_at_event"),
    scope: text({ enum: ["project", "branch", "session"] }),
  };
}

export const entries = sqliteTable(
  "context_entries",
  {
    id: text().primaryKey().notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    sessionId: text("session_id"),
    ...attributionColumns(),
    capture: text("capture_metadata", { mode: "json" }).$type<
      NonNullable<ContextEntry["capture"]>
    >(),
    taskState: text("task_state", { enum: ["pending", "completed"] }),
    category: text({
      enum: [
        "decision",
        "task",
        "constraint",
        "progress",
        "file_change",
        "issue",
        "handoff_note",
      ],
    }).notNull(),
    content: text().notNull(),
    sourceReference: text("source_reference"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    schemaVersion: integer("schema_version").notNull(),
  },
  (t) => [
    uniqueIndex("entries_project_id").on(t.projectId, t.id),
    index("entries_content_lookup").on(
      t.projectId,
      t.branchId,
      t.sessionId,
      t.category,
    ),
    index("entries_project_time").on(t.projectId, t.createdAt, t.id),
    index("entries_project_category_time").on(
      t.projectId,
      t.category,
      t.createdAt,
      t.id,
    ),
    index("entries_project_session_time").on(
      t.projectId,
      t.sessionId,
      t.createdAt,
      t.id,
    ),
    foreignKey({
      columns: [t.projectId, t.sessionId],
      foreignColumns: [sessions.projectId, sessions.id],
    }),
  ],
);

export const events = sqliteTable(
  "context_events",
  {
    sequence: integer().primaryKey({ autoIncrement: true }),
    id: text().notNull().unique(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    sessionId: text("session_id"),
    ...attributionColumns(),
    eventType: text("event_type").notNull(),
    payload: text({ mode: "json" }).$type<ContextEvent["payload"]>().notNull(),
    timestamp: text().notNull(),
    schemaVersion: integer("schema_version").notNull(),
  },
  (t) => [
    index("events_project_sequence").on(t.projectId, t.sequence),
    index("events_project_session").on(t.projectId, t.sessionId),
    foreignKey({
      columns: [t.projectId, t.sessionId],
      foreignColumns: [sessions.projectId, sessions.id],
    }),
  ],
);

export const snapshots = sqliteTable(
  "context_snapshots",
  {
    details: text("details", { mode: "json" }).$type<
      NonNullable<ContextSnapshot["details"]>
    >(),
    id: text().primaryKey().notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    createdAt: text("created_at").notNull(),
    schemaVersion: integer("schema_version").notNull(),
  },
  (t) => [uniqueIndex("snapshots_project_id").on(t.projectId, t.id)],
);

export const snapshotEntries = sqliteTable(
  "snapshot_entries",
  {
    snapshotId: text("snapshot_id").notNull(),
    projectId: text("project_id").notNull(),
    entryId: text("entry_id").notNull(),
    position: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.snapshotId, t.position] }),
    uniqueIndex("snapshot_entry_unique").on(t.snapshotId, t.entryId),
    index("snapshot_entries_project_snapshot").on(t.projectId, t.snapshotId),
    index("snapshot_entries_project_entry").on(t.projectId, t.entryId),
    foreignKey({
      columns: [t.projectId, t.snapshotId],
      foreignColumns: [snapshots.projectId, snapshots.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.projectId, t.entryId],
      foreignColumns: [entries.projectId, entries.id],
    }),
  ],
);

export const handoffs = sqliteTable(
  "handoffs",
  {
    id: text().primaryKey().notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    sourceSessionId: text("source_session_id"),
    sourceBranchId: text("source_branch_id"),
    details: text("details", { mode: "json" }).$type<
      NonNullable<Handoff["details"]>
    >(),
    destinationSessionId: text("destination_session_id"),
    snapshotId: text("snapshot_id").notNull(),
    createdAt: text("created_at").notNull(),
    status: text({ enum: ["pending", "completed", "cancelled"] }).notNull(),
  },
  (t) => [
    index("handoffs_project_time").on(t.projectId, t.createdAt, t.id),
    index("handoffs_project_source").on(t.projectId, t.sourceSessionId),
    index("handoffs_project_destination").on(
      t.projectId,
      t.destinationSessionId,
    ),
    index("handoffs_project_snapshot").on(t.projectId, t.snapshotId),
    foreignKey({
      columns: [t.projectId, t.sourceSessionId],
      foreignColumns: [sessions.projectId, sessions.id],
    }),
    foreignKey({
      columns: [t.projectId, t.destinationSessionId],
      foreignColumns: [sessions.projectId, sessions.id],
    }),
    foreignKey({
      columns: [t.projectId, t.snapshotId],
      foreignColumns: [snapshots.projectId, snapshots.id],
    }),
  ],
);
