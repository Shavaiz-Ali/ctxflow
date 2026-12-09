import type { Database } from "better-sqlite3";

export type LiveScope = {
  projectId: string;
  sessionId: string | null;
  branchId: string | null;
};
export type LiveEvent = {
  id: string;
  sequence: number;
  kind: "context.created" | "context.updated" | "context.deleted";
  entryId: string;
  projectId: string;
  sessionId: string | null;
  branchId: string | null;
  at: string;
  provider: string | null;
};
export type LiveSession = LiveScope & {
  sessionId: string;
  worktreeId: string | null;
  provider: string;
  branch: string | null;
  worktree: string | null;
  previousBranchId: string | null;
  head: string | null;
  previousHead: string | null;
  startedAt: string;
  seenAt: string;
  leaseUntil: string;
  state: "active" | "idle" | "stale" | "ended";
};
export type LiveCursor = {
  ack: number;
  attemptedAt: string | null;
  exposedAt: string | null;
  offerId: string | null;
  offeredThrough: number | null;
  failures: number;
  updatedAt: string;
};
type Observation = Pick<
  LiveSession,
  | "projectId"
  | "sessionId"
  | "branchId"
  | "worktreeId"
  | "head"
  | "seenAt"
  | "leaseUntil"
>;
const branchKey = (scope: LiveScope) => scope.branchId ?? "";
const columns = `l.project_id AS projectId, l.session_id AS sessionId, l.branch_id AS branchId, l.worktree_id AS worktreeId,
  s.provider_id AS provider, b.name AS branch, w.path AS worktree, l.previous_branch_id AS previousBranchId,
  l.head, l.previous_head AS previousHead, s.started_at AS startedAt, l.seen_at AS seenAt, l.lease_until AS leaseUntil,
  CASE WHEN s.status = 'ended' THEN 'ended' WHEN l.lease_until <= @now THEN 'stale'
    WHEN l.seen_at <= @idle THEN 'idle' ELSE 'active' END AS state`;
const joins = `FROM live_sessions l JOIN agent_sessions s ON s.id=l.session_id AND s.project_id=l.project_id
  LEFT JOIN branches b ON b.id=l.branch_id LEFT JOIN worktrees w ON w.id=l.worktree_id`;
const visible = `e.project_id = @projectId AND (
  e.scope = 'project' OR (e.branch_id IS NULL AND e.scope IS NULL AND e.session_id IS NULL)
  OR (e.branch_id IS @branchId AND (e.session_id = @sessionId OR (e.branch_id IS NOT NULL AND e.scope IS NOT 'session')))
)`;
const cursorColumns = `ack, attempted_at AS attemptedAt, exposed_at AS exposedAt, offer_id AS offerId,
  offered_through AS offeredThrough, failures, updated_at AS updatedAt`;

export function liveRepositories(db: Database) {
  return {
    /** Pair lease authorization and replay reads in one read snapshot. */
    snapshot<T>(read: () => T): T {
      return db.transaction(read).deferred();
    },
    settings(projectId: string) {
      const row = db
        .prepare<[string], { paused: number; leaseSeconds: number }>(
          "SELECT paused,lease_seconds AS leaseSeconds FROM live_settings WHERE project_id=?",
        )
        .get(projectId);
      return {
        paused: row?.paused === 1,
        leaseSeconds: row?.leaseSeconds ?? 1800,
      };
    },
    configure(projectId: string, paused: boolean, leaseSeconds: number) {
      db.prepare(`INSERT INTO live_settings VALUES (?,?,?) ON CONFLICT(project_id)
        DO UPDATE SET paused=excluded.paused,lease_seconds=excluded.lease_seconds`).run(
        projectId,
        Number(paused),
        leaseSeconds,
      );
    },
    observe(session: Observation) {
      // Previous checkout survives subsequent observations on the new checkout.
      db.prepare(`INSERT INTO live_sessions (session_id,project_id,branch_id,worktree_id,head,seen_at,lease_until)
        VALUES (@sessionId,@projectId,@branchId,@worktreeId,@head,@seenAt,@leaseUntil)
        ON CONFLICT(session_id) DO UPDATE SET
          previous_branch_id=CASE WHEN branch_id IS NOT excluded.branch_id THEN branch_id ELSE previous_branch_id END,
          previous_head=CASE WHEN head IS NOT excluded.head THEN head ELSE previous_head END,
          branch_id=excluded.branch_id, worktree_id=excluded.worktree_id, head=excluded.head,
          seen_at=excluded.seen_at, lease_until=excluded.lease_until
        WHERE project_id=excluded.project_id AND seen_at<=excluded.seen_at`).run(
        session,
      );
    },
    sessions(projectId: string, now: string, idle: string) {
      return db
        .prepare<{ projectId: string; now: string; idle: string }, LiveSession>(
          `SELECT ${columns} ${joins} WHERE l.project_id=@projectId ORDER BY l.seen_at DESC,l.session_id LIMIT 100`,
        )
        .all({ projectId, now, idle });
    },
    session(projectId: string, sessionId: string, now: string, idle: string) {
      return db
        .prepare<
          { projectId: string; sessionId: string; now: string; idle: string },
          LiveSession
        >(
          `SELECT ${columns} ${joins} WHERE l.project_id=@projectId AND l.session_id=@sessionId`,
        )
        .get({ projectId, sessionId, now, idle });
    },
    position(projectId: string) {
      return (
        db
          .prepare<[string], { sequence: number }>(
            "SELECT coalesce(max(sequence),0) AS sequence FROM context_events WHERE project_id=?",
          )
          .get(projectId)?.sequence ?? 0
      );
    },
    // Keep the live replay horizon bounded without deleting the historical log.
    floor(projectId: string) {
      return (
        db
          .prepare<[string], { sequence: number }>(
            "SELECT sequence FROM live_event_refs WHERE project_id=? ORDER BY sequence DESC LIMIT 1 OFFSET 5000",
          )
          .get(projectId)?.sequence ?? 0
      );
    },
    events(
      scope: LiveScope,
      after: number,
      limit: number,
      ignoreOwn: boolean,
      newest = false,
    ) {
      return db
        .prepare<
          LiveScope & { after: number; limit: number; ignoreOwn: number },
          LiveEvent
        >(
          `SELECT e.id,e.sequence,e.event_type AS kind,e.entry_id AS entryId,e.project_id AS projectId,
          e.session_id AS sessionId,e.branch_id AS branchId,e.timestamp AS at,s.provider_id AS provider
         FROM live_event_refs e LEFT JOIN agent_sessions s ON s.id=e.session_id
         WHERE ${visible} AND e.sequence>@after AND (@ignoreOwn=0 OR @sessionId IS NULL OR e.session_id IS NOT @sessionId OR e.event_type='context.deleted')
         ORDER BY e.sequence ${newest ? "DESC" : "ASC"} LIMIT @limit`,
        )
        .all({ ...scope, after, limit, ignoreOwn: Number(ignoreOwn) });
    },
    pending(scope: LiveScope, countAfter: number) {
      return (
        db
          .prepare<LiveScope & { countAfter: number }, { count: number }>(
            `SELECT count(*) AS count FROM live_event_refs e WHERE ${visible} AND e.sequence>@countAfter
          AND (@sessionId IS NULL OR e.session_id IS NOT @sessionId OR e.event_type='context.deleted')`,
          )
          .get({ ...scope, countAfter })?.count ?? 0
      );
    },
    cursor(scope: LiveScope) {
      return db
        .prepare<[string, string | null, string], LiveCursor>(
          `SELECT ${cursorColumns} FROM live_cursors WHERE project_id=? AND session_id=? AND branch_key=?`,
        )
        .get(scope.projectId, scope.sessionId, branchKey(scope));
    },
    initialize(scope: LiveScope, initial: number, now: string) {
      db.prepare(`INSERT INTO live_cursors (project_id,session_id,branch_key,ack,updated_at)
        VALUES (?,?,?,?,?) ON CONFLICT(project_id,session_id,branch_key) DO NOTHING`).run(
        scope.projectId,
        scope.sessionId,
        branchKey(scope),
        initial,
        now,
      );
    },
    offer(scope: LiveScope, id: string, through: number, now: string) {
      db.prepare(`UPDATE live_cursors SET offer_id=?,offered_through=?,attempted_at=?,updated_at=?
        WHERE project_id=? AND session_id=? AND branch_key=? AND ack<?`).run(
        id,
        through,
        now,
        now,
        scope.projectId,
        scope.sessionId,
        branchKey(scope),
        through,
      );
    },
    acknowledge(
      projectId: string,
      sessionId: string,
      offer: string,
      time: string,
    ) {
      return (
        db
          .prepare(`UPDATE live_cursors SET ack=offered_through, exposed_at=?, updated_at=?,
        offer_id=NULL,offered_through=NULL WHERE project_id=? AND session_id=? AND offer_id=? AND offered_through>ack`)
          .run(time, time, projectId, sessionId, offer).changes > 0
      );
    },
    fail(scope: LiveScope, offer: string, time: string) {
      db.prepare(`UPDATE live_cursors SET failures=failures+1,updated_at=?
        WHERE project_id=? AND session_id=? AND branch_key=? AND offer_id=?`).run(
        time,
        scope.projectId,
        scope.sessionId,
        branchKey(scope),
        offer,
      );
    },
    // Invisible or coalesced events do not need a host acknowledgement.
    skip(scope: LiveScope, through: number, now: string) {
      db.prepare(`UPDATE live_cursors SET ack=?,updated_at=?,offer_id=NULL,offered_through=NULL
        WHERE project_id=? AND session_id=? AND branch_key=? AND ack<?`).run(
        through,
        now,
        scope.projectId,
        scope.sessionId,
        branchKey(scope),
        through,
      );
    },
    dismiss(projectId: string, warningId: string, at: string) {
      db.prepare(
        `INSERT INTO live_warning_acks VALUES (?,?,?) ON CONFLICT DO NOTHING`,
      ).run(projectId, warningId, at);
    },
    dismissed(projectId: string, warningId: string) {
      return (
        db
          .prepare<[string, string], { at: string }>(
            "SELECT acknowledged_at AS at FROM live_warning_acks WHERE project_id=? AND warning_id=?",
          )
          .get(projectId, warningId)?.at ?? null
      );
    },
  };
}
