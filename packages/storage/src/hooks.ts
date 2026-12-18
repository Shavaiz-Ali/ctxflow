import type { HookFact, LifecycleKind } from "@ctxflow/core";
import type { Database } from "better-sqlite3";

export type CaptureSettings = { enabled: boolean; maxTokens: number };
export type ManagedIntegration = {
  id: string;
  projectId: string;
  worktree: string;
  provider: string;
  plan: string;
  ready: number;
};
export type HookReceipt = {
  id: string;
  projectId: string;
  sessionId: string;
  provider: string;
  branchId: string | null;
  worktreeId: string | null;
  branchName: string | null;
  commit: string | null;
  kind: LifecycleKind;
  sourceKey: string;
  observedAt: string;
  receivedAt: string;
  fact: HookFact | null;
  entryId: string | null;
};

const managedColumns =
  "id, project_id AS projectId, worktree_path AS worktree, provider, plan, ready";
const receiptColumns =
  "id, project_id AS projectId, session_id AS sessionId, provider, branch_id AS branchId, worktree_id AS worktreeId, branch_name AS branchName, commit_sha AS [commit], kind, source_key AS sourceKey, observed_at AS observedAt, received_at AS receivedAt, fact, entry_id AS entryId";
type ReceiptRow = Omit<HookReceipt, "fact"> & { fact: string | null };

export function hookRepositories(db: Database) {
  return {
    settings(projectId: string): CaptureSettings {
      const row = db
        .prepare<[string], { enabled: number; maxTokens: number }>(
          "SELECT enabled, max_tokens AS maxTokens FROM capture_settings WHERE project_id = ?",
        )
        .get(projectId);
      return { enabled: row?.enabled === 1, maxTokens: row?.maxTokens ?? 2500 };
    },
    setSettings(projectId: string, settings: CaptureSettings) {
      db.prepare(`INSERT INTO capture_settings VALUES (?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET enabled = excluded.enabled, max_tokens = excluded.max_tokens`).run(
        projectId,
        Number(settings.enabled),
        settings.maxTokens,
      );
    },
    installation(id: string) {
      return db
        .prepare<[string], ManagedIntegration>(
          `SELECT ${managedColumns} FROM managed_agent_hooks WHERE id = ?`,
        )
        .get(id);
    },
    installations(projectId: string, worktree: string) {
      return db
        .prepare<[string, string], ManagedIntegration>(
          `SELECT ${managedColumns} FROM managed_agent_hooks WHERE project_id = ? AND worktree_path = ? ORDER BY provider`,
        )
        .all(projectId, worktree);
    },
    addInstallation(record: ManagedIntegration) {
      db.prepare(
        "INSERT INTO managed_agent_hooks (id,project_id,worktree_path,provider,plan) VALUES (@id,@projectId,@worktree,@provider,@plan)",
      ).run(record);
    },
    pendingInstallation(record: ManagedIntegration) {
      db.prepare(
        "UPDATE managed_agent_hooks SET ready = 0, plan = ? WHERE id = ?",
      ).run(record.plan, record.id);
    },
    readyInstallation(id: string) {
      db.prepare("UPDATE managed_agent_hooks SET ready = 1 WHERE id = ?").run(
        id,
      );
    },
    removeInstallation(id: string) {
      db.prepare("DELETE FROM managed_agent_hooks WHERE id = ?").run(id);
    },
    sessionId(projectId: string, provider: string, externalId: string) {
      return db
        .prepare<[string, string, string], { id: string }>(
          "SELECT id FROM agent_sessions WHERE project_id = ? AND provider_id = ? AND external_session_id = ?",
        )
        .get(projectId, provider, externalId)?.id;
    },
    staleSessions(projectId: string, cutoff: string) {
      return db
        .prepare<[string, string], { id: string }>(
          `SELECT s.id FROM agent_sessions s WHERE s.project_id = ? AND s.status = 'active'
        AND s.last_activity_at < ? AND EXISTS (SELECT 1 FROM hook_deliveries h WHERE h.session_id = s.id)
        ORDER BY s.last_activity_at LIMIT 32`,
        )
        .all(projectId, cutoff);
    },
    endReason(sessionId: string, reason: "reported" | "interrupted" | null) {
      if (reason === null)
        db.prepare("DELETE FROM hook_session_ends WHERE session_id = ?").run(
          sessionId,
        );
      else
        db.prepare(
          "INSERT OR REPLACE INTO hook_session_ends VALUES (?, ?)",
        ).run(sessionId, reason);
    },
    lastSessionReceipt(sessionId: string) {
      return db
        .prepare<[string], ReceiptRow>(
          `SELECT ${receiptColumns} FROM hook_deliveries WHERE session_id = ? ORDER BY received_at DESC, rowid DESC LIMIT 1`,
        )
        .get(sessionId);
    },
    seen(
      projectId: string,
      sessionId: string,
      kind: LifecycleKind,
      sourceKey: string,
    ) {
      return !!db
        .prepare(
          "SELECT 1 FROM hook_deliveries WHERE project_id=? AND session_id=? AND kind=? AND source_key=?",
        )
        .get(projectId, sessionId, kind, sourceKey);
    },
    insert(receipt: HookReceipt) {
      return (
        db
          .prepare(`INSERT INTO hook_deliveries (id,project_id,session_id,provider,branch_id,worktree_id,branch_name,commit_sha,kind,source_key,observed_at,received_at,fact,entry_id)
        VALUES (@id,@projectId,@sessionId,@provider,@branchId,@worktreeId,@branchName,@commit,@kind,@sourceKey,@observedAt,@receivedAt,@fact,@entryId)
        ON CONFLICT(project_id,session_id,kind,source_key) DO NOTHING`)
          .run({
            ...receipt,
            fact: receipt.fact ? JSON.stringify(receipt.fact) : null,
          }).changes > 0
      );
    },
    link(receiptId: string, entryId: string) {
      db.prepare("UPDATE hook_deliveries SET entry_id = ? WHERE id = ?").run(
        entryId,
        receiptId,
      );
    },
    records(
      projectId: string,
      limit: number,
      offset: number,
      branchId?: string,
    ) {
      return db
        .prepare<
          [string, ...string[], number, number],
          ReceiptRow & { endReason: string | null }
        >(
          `SELECT ${receiptColumns}, (SELECT reason FROM hook_session_ends WHERE session_id = h.session_id) AS endReason
         FROM hook_deliveries h WHERE project_id = ? ${branchId === undefined ? "" : "AND branch_id = ?"}
         ORDER BY received_at DESC, rowid DESC LIMIT ? OFFSET ?`,
        )
        .all(
          projectId,
          ...(branchId === undefined ? [] : [branchId]),
          limit,
          offset,
        )
        .map((row) => ({
          ...row,
          fact: row.fact ? (JSON.parse(row.fact) as HookFact) : null,
        }));
    },
    linkCheckpoint(
      id: string,
      worktreeId: string | null,
      sessions: string[],
      reason: LifecycleKind,
    ) {
      db.prepare("INSERT INTO hook_checkpoints VALUES (?, ?, ?, ?)").run(
        id,
        worktreeId,
        JSON.stringify(sessions),
        reason,
      );
    },
    checkpoints(
      projectId: string,
      branchId: string,
      limit: number,
      offset: number,
    ) {
      return db
        .prepare<[string, string, number, number]>(
          `SELECT b.id, b.created_at AS createdAt, b.from_sequence AS fromSequence, b.through_sequence AS throughSequence,
          b.commit_sha AS [commit], b.last_active_agent AS provider, b.last_activity_at AS lastActivityAt,
          b.evidence, h.worktree_id AS worktreeId, h.sessions, h.reason
        FROM branch_checkpoints b LEFT JOIN hook_checkpoints h ON h.id = b.id WHERE b.project_id = ? AND b.branch_id = ?
        ORDER BY b.through_sequence DESC, b.created_at DESC, b.id DESC LIMIT ? OFFSET ?`,
        )
        .all(projectId, branchId, limit, offset)
        .map((value) => {
          const row = value as {
            id: string;
            sessions: string | null;
            evidence: string;
          };
          return {
            ...row,
            sessions: row.sessions
              ? (JSON.parse(row.sessions) as string[])
              : [],
            evidence: JSON.parse(row.evidence) as string[],
          };
        });
    },
    redact(projectId: string, entryId: string, time: string) {
      const removed =
        db
          .prepare(
            `INSERT INTO removed_context_entries SELECT project_id,id,? FROM context_entries WHERE project_id = ? AND id = ?
         ON CONFLICT DO NOTHING`,
          )
          .run(time, projectId, entryId).changes > 0;
      if (removed) {
        // Keep historical foreign keys valid while dropping evidence from
        // ordinary reads and clearing the corresponding automatic tool facts.
        db.prepare(
          "UPDATE context_entries SET content = '[Removed]', source_reference = NULL, capture_metadata = NULL, updated_at = ? WHERE project_id = ? AND id = ?",
        ).run(time, projectId, entryId);
        db.prepare(
          "UPDATE hook_deliveries SET fact = NULL WHERE project_id = ? AND entry_id = ?",
        ).run(projectId, entryId);
      }
      return removed;
    },
  };
}
