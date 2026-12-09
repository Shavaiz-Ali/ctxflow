import { randomUUID } from "node:crypto";
import type { GitState } from "@ctxflow/core";
import type { Database } from "better-sqlite3";

export interface Branch {
  id: string;
  projectId: string;
  name: string;
  ref: string;
  status: "active" | "archived";
  commit: string | null;
  createdAt: string;
  observedAt: string;
}
export interface Worktree {
  id: string;
  projectId: string;
  path: string;
  gitDir: string;
  branchId: string | null;
  commit: string | null;
  observedAt: string;
}
export interface Checkpoint {
  id: string;
  projectId: string;
  branchId: string;
  createdAt: string;
  fromSequence: number;
  throughSequence: number;
  lastActiveAgent: string | null;
  lastActivityAt: string | null;
  commit: string | null;
  evidence: string[];
}

const branchColumns =
  "id, project_id AS projectId, name, ref, status, commit_sha AS [commit], created_at AS createdAt, observed_at AS observedAt";
const worktreeColumns =
  "id, project_id AS projectId, path, git_dir AS gitDir, branch_id AS branchId, commit_sha AS [commit], observed_at AS observedAt";
type CheckpointRow = Omit<Checkpoint, "evidence"> & { evidence: string };
const checkpointColumns =
  "id, project_id AS projectId, branch_id AS branchId, created_at AS createdAt, from_sequence AS fromSequence, through_sequence AS throughSequence, commit_sha AS [commit], evidence, last_active_agent AS lastActiveAgent, last_activity_at AS lastActivityAt";

export function gitRepositories(db: Database) {
  const branches = db.prepare<[string], Branch>(
    `SELECT ${branchColumns} FROM branches WHERE project_id = ? ORDER BY name, created_at DESC, id`,
  );
  const worktree = db.prepare<[string], Worktree>(
    `SELECT ${worktreeColumns} FROM worktrees WHERE git_dir = ? AND active = 1`,
  );
  function observeBranch(
    projectId: string,
    ref: string,
    commit: string | null,
    time: string,
  ): Branch {
    const existing = db
      .prepare<[string, string], Branch>(`SELECT ${branchColumns} FROM branches
      WHERE project_id = ? AND ref = ? AND status = 'active'`)
      .get(projectId, ref);
    const branch: Branch = {
      id: existing?.id ?? randomUUID(),
      projectId,
      name: ref.slice(11),
      ref,
      status: "active",
      commit,
      createdAt: existing?.createdAt ?? time,
      observedAt: time,
    };
    db.prepare(`INSERT INTO branches (id, project_id, name, ref, status, commit_sha, created_at, observed_at)
      VALUES (@id, @projectId, @name, @ref, @status, @commit, @createdAt, @observedAt)
      ON CONFLICT(id) DO UPDATE SET commit_sha = excluded.commit_sha, observed_at = excluded.observed_at`).run(
      branch,
    );
    return branch;
  }
  return {
    observeBranch,
    projectForCommonDir(commonDir: string) {
      return db
        .prepare<[string], { id: string }>(
          "SELECT id FROM projects WHERE git_common_dir = ?",
        )
        .get(commonDir)?.id;
    },
    legacyId(root: string) {
      return db
        .prepare<[string], { id: string }>(
          "SELECT id FROM projects WHERE root_path = ? AND git_common_dir IS NULL",
        )
        .get(root)?.id;
    },
    bind(projectId: string, commonDir: string) {
      const result = db
        .prepare(
          "UPDATE projects SET git_common_dir = ? WHERE id = ? AND (git_common_dir IS NULL OR git_common_dir = ?)",
        )
        .run(commonDir, projectId, commonDir);
      if (!result.changes)
        throw new Error(
          "The project is already associated with a different Git common directory.",
        );
    },
    branches(projectId: string): Branch[] {
      return branches.all(projectId);
    },
    worktree(gitDir: string): Worktree | undefined {
      return worktree.get(gitDir);
    },
    observe(
      projectId: string,
      state: GitState,
      time: string,
      reconcile = true,
    ): { branch: Branch | null; worktree: Worktree } {
      // A ref can disappear after a rename or deletion. Preserve that branch
      // ID and its history unless Git supplies a trustworthy continuity signal.
      const active = reconcile
        ? branches.all(projectId).filter((branch) => branch.status === "active")
        : [];
      for (const branch of active) {
        if (state.refs.has(branch.ref) || state.headRef === branch.ref)
          continue;
        db.prepare(
          "UPDATE branches SET status = 'archived', observed_at = ? WHERE id = ?",
        ).run(time, branch.id);
      }
      const branch = state.headRef?.startsWith("refs/heads/")
        ? observeBranch(projectId, state.headRef, state.commit, time)
        : null;
      const knownTrees = reconcile
        ? db
            .prepare<[string], Worktree>(
              `SELECT ${worktreeColumns} FROM worktrees WHERE project_id = ? AND active = 1`,
            )
            .all(projectId)
        : [];
      for (const old of knownTrees) {
        if (
          old.gitDir !== state.gitDir &&
          !state.worktreePaths.includes(old.path)
        ) {
          db.prepare(
            "UPDATE worktrees SET active = 0, observed_at = ? WHERE id = ?",
          ).run(time, old.id);
        }
      }
      const previous = worktree.get(state.gitDir);
      if (previous && previous.projectId !== projectId)
        throw new Error("The worktree belongs to a different registration.");
      const tree = {
        id: previous?.id ?? randomUUID(),
        projectId,
        path: state.rootPath,
        gitDir: state.gitDir,
        commonDir: state.commonDir,
        branchId: branch?.id ?? null,
        commit: state.commit,
        observedAt: time,
      };
      db.prepare(`INSERT INTO worktrees (id, project_id, path, git_dir, common_dir, branch_id, commit_sha, observed_at)
        VALUES (@id, @projectId, @path, @gitDir, @commonDir, @branchId, @commit, @observedAt)
        ON CONFLICT(git_dir) WHERE active = 1 DO UPDATE SET path = excluded.path, branch_id = excluded.branch_id,
        commit_sha = excluded.commit_sha, observed_at = excluded.observed_at`).run(
        tree,
      );
      return { branch, worktree: tree };
    },
    assertAttribution(
      projectId: string,
      branchId?: string | null,
      worktreeId?: string | null,
    ) {
      if (
        branchId &&
        !db
          .prepare("SELECT 1 FROM branches WHERE project_id = ? AND id = ?")
          .get(projectId, branchId)
      ) {
        throw new Error("The branch does not belong to this project.");
      }
      if (
        worktreeId &&
        !db
          .prepare("SELECT 1 FROM worktrees WHERE project_id = ? AND id = ?")
          .get(projectId, worktreeId)
      ) {
        throw new Error("The worktree does not belong to this project.");
      }
    },
    checkpoint(projectId: string, branchId: string): Checkpoint | undefined {
      const row = db
        .prepare<
          [string, string],
          CheckpointRow
        >(`SELECT ${checkpointColumns} FROM branch_checkpoints
        WHERE project_id = ? AND branch_id = ? ORDER BY through_sequence DESC, created_at DESC, id DESC LIMIT 1`)
        .get(projectId, branchId);
      return row && { ...row, evidence: JSON.parse(row.evidence) as string[] };
    },
    insertCheckpoint(checkpoint: Checkpoint) {
      db.prepare(`INSERT INTO branch_checkpoints (id, project_id, branch_id, created_at, from_sequence, through_sequence, commit_sha, evidence, last_active_agent, last_activity_at)
        VALUES (@id, @projectId, @branchId, @createdAt, @fromSequence, @throughSequence, @commit, @evidence, @lastActiveAgent, @lastActivityAt)`).run(
        { ...checkpoint, evidence: JSON.stringify(checkpoint.evidence) },
      );
    },
  };
}
