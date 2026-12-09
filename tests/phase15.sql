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
PRAGMA user_version = 2;
