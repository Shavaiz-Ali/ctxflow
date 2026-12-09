import type { Database } from "better-sqlite3";

// Migrations are append-only. Keep the Drizzle schema in schema.ts aligned
// with the resulting database after every migration.
const migrations = [
  `
  CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, root_path TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE agent_sessions (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id),
    provider_id TEXT NOT NULL, external_session_id TEXT NOT NULL, started_at TEXT NOT NULL,
    ended_at TEXT, status TEXT NOT NULL);
  CREATE UNIQUE INDEX sessions_project_id ON agent_sessions(project_id, id);
  CREATE UNIQUE INDEX sessions_external_id ON agent_sessions(project_id, provider_id, external_session_id);

  CREATE TABLE context_entries (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id),
    session_id TEXT, category TEXT NOT NULL, content TEXT NOT NULL, source_reference TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, schema_version INTEGER NOT NULL,
    FOREIGN KEY (project_id, session_id) REFERENCES agent_sessions(project_id, id));
  CREATE UNIQUE INDEX entries_project_id ON context_entries(project_id, id);
  CREATE UNIQUE INDEX entries_content ON context_entries(project_id, ifnull(session_id, ''), category, content);
  CREATE INDEX entries_project_time ON context_entries(project_id, created_at, id);
  CREATE INDEX entries_project_category_time ON context_entries(project_id, category, created_at, id);
  CREATE INDEX entries_project_session_time ON context_entries(project_id, session_id, created_at, id);

  CREATE TABLE context_events (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
    project_id TEXT NOT NULL REFERENCES projects(id), session_id TEXT, event_type TEXT NOT NULL,
    payload TEXT NOT NULL, timestamp TEXT NOT NULL, schema_version INTEGER NOT NULL,
    FOREIGN KEY (project_id, session_id) REFERENCES agent_sessions(project_id, id));
  CREATE INDEX events_project_sequence ON context_events(project_id, sequence);
  CREATE INDEX events_project_session ON context_events(project_id, session_id);

  CREATE TABLE context_snapshots (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id),
    created_at TEXT NOT NULL, schema_version INTEGER NOT NULL);
  CREATE UNIQUE INDEX snapshots_project_id ON context_snapshots(project_id, id);
  CREATE TABLE snapshot_entries (snapshot_id TEXT NOT NULL, project_id TEXT NOT NULL, entry_id TEXT NOT NULL,
    position INTEGER NOT NULL, PRIMARY KEY (snapshot_id, position),
    FOREIGN KEY (project_id, snapshot_id) REFERENCES context_snapshots(project_id, id) ON DELETE CASCADE,
    FOREIGN KEY (project_id, entry_id) REFERENCES context_entries(project_id, id));
  CREATE UNIQUE INDEX snapshot_entry_unique ON snapshot_entries(snapshot_id, entry_id);
  CREATE INDEX snapshot_entries_project_snapshot ON snapshot_entries(project_id, snapshot_id);
  CREATE INDEX snapshot_entries_project_entry ON snapshot_entries(project_id, entry_id);

  CREATE TABLE handoffs (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id),
    source_session_id TEXT NOT NULL, destination_session_id TEXT, snapshot_id TEXT NOT NULL, created_at TEXT NOT NULL,
    status TEXT NOT NULL, FOREIGN KEY (project_id, source_session_id) REFERENCES agent_sessions(project_id, id),
    FOREIGN KEY (project_id, destination_session_id) REFERENCES agent_sessions(project_id, id),
    FOREIGN KEY (project_id, snapshot_id) REFERENCES context_snapshots(project_id, id));
  CREATE INDEX handoffs_project_time ON handoffs(project_id, created_at, id);
  CREATE INDEX handoffs_project_source ON handoffs(project_id, source_session_id);
  CREATE INDEX handoffs_project_destination ON handoffs(project_id, destination_session_id);
  CREATE INDEX handoffs_project_snapshot ON handoffs(project_id, snapshot_id);
  `,
  `
  ALTER TABLE projects ADD COLUMN git_common_dir TEXT;
  CREATE UNIQUE INDEX projects_git_common ON projects(git_common_dir);

  CREATE TABLE branches (
    id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id),
    name TEXT NOT NULL, ref TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','archived')),
    commit_sha TEXT, created_at TEXT NOT NULL, observed_at TEXT NOT NULL,
    UNIQUE(project_id, id)
  );
  CREATE UNIQUE INDEX branches_active_ref ON branches(project_id, ref) WHERE status = 'active';
  CREATE INDEX branches_project_name ON branches(project_id, name, created_at);
  CREATE TABLE worktrees (
    id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id),
    path TEXT NOT NULL, git_dir TEXT NOT NULL, common_dir TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
    branch_id TEXT, commit_sha TEXT, observed_at TEXT NOT NULL, UNIQUE(project_id,id),
    FOREIGN KEY(project_id,branch_id) REFERENCES branches(project_id,id)
  );
  CREATE INDEX worktrees_project ON worktrees(project_id,active);
  CREATE UNIQUE INDEX worktrees_active_git_dir ON worktrees(git_dir) WHERE active = 1;
  ALTER TABLE agent_sessions ALTER COLUMN external_session_id DROP NOT NULL;
  ALTER TABLE agent_sessions ADD COLUMN starting_branch_id TEXT REFERENCES branches(id);
  ALTER TABLE agent_sessions ADD COLUMN worktree_id TEXT REFERENCES worktrees(id);
  ALTER TABLE agent_sessions ADD COLUMN last_activity_at TEXT;
  CREATE INDEX sessions_project_branch ON agent_sessions(project_id, starting_branch_id, started_at);

  ALTER TABLE context_entries ADD COLUMN branch_id TEXT REFERENCES branches(id);
  ALTER TABLE context_entries ADD COLUMN worktree_id TEXT REFERENCES worktrees(id);
  ALTER TABLE context_entries ADD COLUMN branch_name_at_event TEXT;
  ALTER TABLE context_entries ADD COLUMN commit_sha_at_event TEXT;
  ALTER TABLE context_entries ADD COLUMN scope TEXT CHECK(scope IN ('project','branch','session'));
  ALTER TABLE context_entries ADD COLUMN task_state TEXT CHECK(task_state IN ('pending','completed'));
  DROP INDEX entries_content;
  CREATE INDEX entries_content_lookup ON context_entries(project_id, branch_id, session_id, category);
  CREATE INDEX entries_project_branch_time ON context_entries(project_id, branch_id, created_at, id);

  ALTER TABLE context_events ADD COLUMN branch_id TEXT REFERENCES branches(id);
  ALTER TABLE context_events ADD COLUMN worktree_id TEXT REFERENCES worktrees(id);
  ALTER TABLE context_events ADD COLUMN branch_name_at_event TEXT;
  ALTER TABLE context_events ADD COLUMN commit_sha_at_event TEXT;
  ALTER TABLE context_events ADD COLUMN scope TEXT CHECK(scope IN ('project','branch','session'));
  CREATE INDEX events_project_branch ON context_events(project_id,branch_id,sequence);
  CREATE INDEX events_project_session_time ON context_events(project_id,session_id,timestamp);

  CREATE TABLE branch_checkpoints (
    id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id), branch_id TEXT NOT NULL,
    created_at TEXT NOT NULL, from_sequence INTEGER NOT NULL, through_sequence INTEGER NOT NULL,
    commit_sha TEXT, evidence TEXT NOT NULL, last_active_agent TEXT, last_activity_at TEXT,
    FOREIGN KEY(project_id,branch_id) REFERENCES branches(project_id,id)
  );
  CREATE INDEX checkpoints_latest ON branch_checkpoints(project_id,branch_id,through_sequence DESC,created_at DESC);
  `,
  `
  ALTER TABLE context_entries ADD COLUMN capture_metadata TEXT;
  ALTER TABLE context_snapshots ADD COLUMN details TEXT;
  ALTER TABLE handoffs ALTER COLUMN source_session_id DROP NOT NULL;
  ALTER TABLE handoffs ADD COLUMN details TEXT;
  ALTER TABLE handoffs ADD COLUMN source_branch_id TEXT REFERENCES branches(id);
  CREATE INDEX handoffs_project_branch_time ON handoffs(project_id, source_branch_id, created_at DESC, id DESC);
  `,
  `
  CREATE TABLE capture_settings (
    project_id TEXT PRIMARY KEY REFERENCES projects(id), enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
    max_tokens INTEGER NOT NULL CHECK(max_tokens BETWEEN 256 AND 4000)
  );
  CREATE TABLE managed_agent_hooks (
    project_id TEXT NOT NULL REFERENCES projects(id), worktree_path TEXT NOT NULL, provider TEXT NOT NULL,
    id TEXT NOT NULL UNIQUE, plan TEXT NOT NULL, ready INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(project_id, worktree_path, provider)
  );
  CREATE TABLE hook_deliveries (
    id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id),
    session_id TEXT NOT NULL REFERENCES agent_sessions(id), provider TEXT NOT NULL,
    branch_id TEXT REFERENCES branches(id), worktree_id TEXT REFERENCES worktrees(id), branch_name TEXT, commit_sha TEXT,
    kind TEXT NOT NULL, source_key TEXT NOT NULL, observed_at TEXT NOT NULL, received_at TEXT NOT NULL,
    fact TEXT, entry_id TEXT REFERENCES context_entries(id),
    UNIQUE(project_id, session_id, kind, source_key)
  );
  CREATE INDEX hook_deliveries_recent ON hook_deliveries(project_id,received_at DESC,id);
  CREATE INDEX hook_deliveries_session ON hook_deliveries(session_id,received_at DESC);
  CREATE INDEX hook_deliveries_branch ON hook_deliveries(project_id,branch_id,received_at DESC);
  CREATE INDEX hook_deliveries_entry ON hook_deliveries(entry_id);
  CREATE TABLE hook_checkpoints (
    id TEXT PRIMARY KEY REFERENCES branch_checkpoints(id), worktree_id TEXT REFERENCES worktrees(id),
    sessions TEXT NOT NULL, reason TEXT NOT NULL
  );
  CREATE TABLE hook_session_ends (session_id TEXT PRIMARY KEY REFERENCES agent_sessions(id), reason TEXT NOT NULL);
  CREATE TABLE removed_context_entries (
    project_id TEXT NOT NULL REFERENCES projects(id), entry_id TEXT NOT NULL REFERENCES context_entries(id),
    removed_at TEXT NOT NULL, PRIMARY KEY(project_id,entry_id)
  );
  `,
  `
  CREATE TABLE live_settings (
    project_id TEXT PRIMARY KEY REFERENCES projects(id), paused INTEGER NOT NULL DEFAULT 0,
    lease_seconds INTEGER NOT NULL DEFAULT 1800 CHECK(lease_seconds BETWEEN 60 AND 14400)
  );
  CREATE TABLE live_sessions (
    session_id TEXT PRIMARY KEY REFERENCES agent_sessions(id), project_id TEXT NOT NULL REFERENCES projects(id),
    branch_id TEXT REFERENCES branches(id), worktree_id TEXT REFERENCES worktrees(id), previous_branch_id TEXT,
    head TEXT, previous_head TEXT, seen_at TEXT NOT NULL, lease_until TEXT NOT NULL
  );
  CREATE INDEX live_sessions_project ON live_sessions(project_id,lease_until);
  CREATE TABLE live_cursors (
    project_id TEXT NOT NULL REFERENCES projects(id), session_id TEXT NOT NULL REFERENCES agent_sessions(id),
    branch_key TEXT NOT NULL, ack INTEGER NOT NULL DEFAULT 0, attempted_at TEXT, exposed_at TEXT, updated_at TEXT NOT NULL,
    offer_id TEXT, offered_through INTEGER, failures INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(project_id,session_id,branch_key), UNIQUE(offer_id)
  );
  CREATE TABLE live_warning_acks (
    project_id TEXT NOT NULL REFERENCES projects(id), warning_id TEXT NOT NULL, acknowledged_at TEXT NOT NULL,
    PRIMARY KEY(project_id,warning_id)
  );
  CREATE VIEW live_event_refs AS
    SELECT project_id, sequence, id, event_type, branch_id, session_id, scope, timestamp,
      json_extract(payload, '$.contextEntryId') AS entry_id
    FROM context_events WHERE event_type IN ('context.created','context.updated','context.deleted');
  `,
] as const;

export const schemaVersion = migrations.length;

export function readVersion(db: Database): number {
  return Number(db.pragma("user_version", { simple: true }));
}

export function migrate(db: Database): void {
  // Read the version after acquiring the writer lock so simultaneous first
  // opens cannot both attempt to create the same tables.
  db.exec("BEGIN IMMEDIATE");
  try {
    const current = readVersion(db);
    if (current > schemaVersion)
      throw new Error("This database requires a newer CtxFlow version.");
    for (const [index, migration] of migrations.entries()) {
      if (index < current) continue;
      db.exec(migration);
      db.exec(`PRAGMA user_version = ${index + 1}`);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
