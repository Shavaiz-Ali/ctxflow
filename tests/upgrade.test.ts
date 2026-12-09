import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { databaseFile, openStorage } from "@ctxflow/storage";
import { expect, it } from "vitest";
import { fixture } from "./fixture.js";

it("upgrades a v2 database in place and preserves sessions, evidence, worktrees, snapshots, and handoffs", () => {
  const env = fixture();
  const Database = createRequire(
    new URL("../packages/storage/package.json", import.meta.url),
  )("better-sqlite3") as typeof DatabaseSync;
  try {
    mkdirSync(env.data, { mode: 0o700 });
    const file = databaseFile(env.data);
    const legacy = new Database(file);
    const project = randomUUID();
    const branch = randomUUID();
    const tree = randomUUID();
    const session = randomUUID();
    const entry = randomUUID();
    const event = randomUUID();
    const checkpoint = randomUUID();
    const snapshot = randomUUID();
    const handoff = randomUUID();
    const time = "2025-01-01T00:00:00.000Z";
    const git = join(env.project, ".git");
    try {
      legacy.exec(
        readFileSync(new URL("./phase1.sql", import.meta.url), "utf8"),
      );
      legacy.exec(
        readFileSync(new URL("./phase15.sql", import.meta.url), "utf8"),
      );
      legacy
        .prepare(
          "INSERT INTO projects(id,name,root_path,created_at,updated_at,git_common_dir) VALUES (?,?,?,?,?,?)",
        )
        .run(project, "legacy", env.project, time, time, git);
      legacy
        .prepare(
          "INSERT INTO branches(id,project_id,name,ref,status,created_at,observed_at) VALUES (?,?,?,?,?,?,?)",
        )
        .run(branch, project, "main", "refs/heads/main", "active", time, time);
      legacy
        .prepare(
          "INSERT INTO worktrees(id,project_id,path,git_dir,common_dir,branch_id,observed_at) VALUES (?,?,?,?,?,?,?)",
        )
        .run(tree, project, env.project, git, git, branch, time);
      legacy
        .prepare(
          "INSERT INTO agent_sessions(id,project_id,provider_id,external_session_id,started_at,status,starting_branch_id,worktree_id) VALUES (?,?,?,?,?,?,?,?)",
        )
        .run(
          session,
          project,
          "codex",
          "legacy-external",
          time,
          "active",
          branch,
          tree,
        );
      legacy
        .prepare(
          "INSERT INTO context_entries(id,project_id,session_id,category,content,created_at,updated_at,schema_version,branch_id,worktree_id,scope) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          entry,
          project,
          session,
          "decision",
          "Existing evidence",
          time,
          time,
          2,
          branch,
          tree,
          "session",
        );
      legacy
        .prepare(
          "INSERT INTO context_events(sequence,id,project_id,session_id,event_type,payload,timestamp,schema_version,branch_id) VALUES (?,?,?,?,?,?,?,?,?)",
        )
        .run(
          42,
          event,
          project,
          session,
          "context.created",
          JSON.stringify({ contextEntryId: entry }),
          time,
          2,
          branch,
        );
      legacy
        .prepare(
          "INSERT INTO branch_checkpoints(id,project_id,branch_id,created_at,from_sequence,through_sequence,evidence) VALUES (?,?,?,?,?,?,?)",
        )
        .run(
          checkpoint,
          project,
          branch,
          time,
          42,
          42,
          JSON.stringify([entry]),
        );
      legacy
        .prepare("INSERT INTO context_snapshots VALUES (?,?,?,?)")
        .run(snapshot, project, time, 2);
      legacy
        .prepare("INSERT INTO snapshot_entries VALUES (?,?,?,?)")
        .run(snapshot, project, entry, 0);
      legacy
        .prepare("INSERT INTO handoffs VALUES (?,?,?,?,?,?,?)")
        .run(handoff, project, session, null, snapshot, time, "pending");
    } finally {
      legacy.close();
    }
    if (process.platform !== "win32") chmodSync(file, 0o600);
    const store = openStorage(env.data);
    try {
      expect(store.health().schemaVersion).toBe(5);
      expect(store.projects.get(project)).toMatchObject({
        id: project,
        createdAt: time,
      });
      expect(store.git.projectForCommonDir(git)).toBe(project);
      expect(store.git.worktree(git)).toMatchObject({
        id: tree,
        projectId: project,
        branchId: branch,
      });
      expect(store.sessions.get(project, session)).toMatchObject({
        id: session,
        startingBranchId: branch,
        worktreeId: tree,
      });
      expect(store.entries.get(project, entry)).toMatchObject({
        id: entry,
        branchId: branch,
        capture: null,
        createdAt: time,
      });
      expect(store.events.list(project, 0, 50)).toMatchObject([
        { sequence: 42, event: { id: event, schemaVersion: 2 } },
      ]);
      expect(store.git.checkpoint(project, branch)).toMatchObject({
        id: checkpoint,
        throughSequence: 42,
        evidence: [entry],
      });
      expect(store.snapshots.get(project, snapshot)).toMatchObject({
        contextEntryIds: [entry],
        schemaVersion: 2,
      });
      expect(store.handoffs.get(project, handoff)).toMatchObject({
        sourceSessionId: session,
        snapshotId: snapshot,
      });
    } finally {
      store.close();
    }
  } finally {
    env.clean();
  }
});
