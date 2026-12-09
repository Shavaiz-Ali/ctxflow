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
PRAGMA user_version = 1;
