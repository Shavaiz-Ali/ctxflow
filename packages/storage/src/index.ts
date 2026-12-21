import { closeSync, fstatSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import {
  type AgentSession,
  agentSessionSchema,
  type ContextEntry,
  type ContextEvent,
  type ContextSnapshot,
  contextEntrySchema,
  contextEventSchema,
  ensurePrivateDirectory,
  type Handoff,
  type HookTiming,
  handoffSchema,
  isFsError,
  type Project,
  projectSchema,
  snapshotSchema,
  statIfPresent,
  type ValidatedContextFilters,
} from "@ctxflow/core";
import Database from "better-sqlite3";
import { and, desc, eq, gt, gte, isNull, lte, ne, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { verifyDatabaseFiles } from "./database-files.js";
import { gitRepositories } from "./git.js";
import { hookRepositories } from "./hooks.js";
import { liveRepositories } from "./live.js";

export type { Branch, Checkpoint, Worktree } from "./git.js";
export type {
  CaptureSettings,
  HookReceipt,
  ManagedIntegration,
} from "./hooks.js";

import { migrate, readVersion, schemaVersion } from "./migrations.js";
import {
  entries,
  events,
  handoffs,
  projects,
  sessions,
  snapshotEntries,
  snapshots,
} from "./schema.js";

export type { LiveCursor, LiveEvent, LiveScope, LiveSession } from "./live.js";
export { schemaVersion };

export function verifySqlite(): void {
  const connection = new Database(":memory:");
  try {
    connection.prepare("SELECT 1").get();
  } finally {
    connection.close();
  }
}
export const databaseFile = (directory: string) =>
  join(directory, "context.sqlite");
export type StoredEvent = { sequence: number; event: ContextEvent };

export interface ProjectRepository {
  get(id: string): Project | undefined;
  register(project: Project): boolean;
}
interface ProjectRecords<T> {
  get(projectId: string, id: string): T | undefined;
  insert(record: T): void;
}
export interface SessionRepository extends ProjectRecords<AgentSession> {
  update(session: AgentSession): boolean;
  list(projectId: string, branchId?: string | null): AgentSession[];
}
export type EntryAudience =
  | { scope: "project" | "branch" }
  | {
      scope: "session";
      worktreeId: string | null;
      detachedCommit?: string | null;
    };
export interface EntryRepository extends ProjectRecords<ContextEntry> {
  findDuplicate(entry: ContextEntry): ContextEntry | undefined;
  list(
    projectId: string,
    filters: ValidatedContextFilters,
    audience?: EntryAudience,
    before?: Pick<ContextEntry, "createdAt" | "id">,
  ): ContextEntry[];
}
export interface EventRepository {
  position(): number;
  history(
    projectId: string,
    branchId: string | null,
    sessionId?: string,
    limit?: number,
    offset?: number,
    projectScopeOnly?: boolean,
  ): StoredEvent[];
  sessionBranches(projectId: string, sessionId: string): (string | null)[];
  append(event: ContextEvent): { inserted: boolean; sequence: number };
  list(projectId: string, after: number, limit: number): StoredEvent[];
}
export interface Repositories {
  git: ReturnType<typeof gitRepositories>;
  hooks: ReturnType<typeof hookRepositories>;
  live: ReturnType<typeof liveRepositories>;
  projects: ProjectRepository;
  sessions: SessionRepository;
  entries: EntryRepository;
  events: EventRepository;
  snapshots: ProjectRecords<ContextSnapshot>;
  handoffs: ProjectRecords<Handoff> & {
    list(
      projectId: string,
      options: {
        branchId?: string | null;
        sessionId?: string;
        limit: number;
        offset?: number;
        scopedOnly?: boolean;
      },
    ): Handoff[];
  };
}
export interface Storage extends Repositories {
  transaction<T>(work: (repositories: Repositories) => T): T;
  health(): { schemaVersion: number };
  close(): void;
}

function openPrivateFile(filename: string): void {
  try {
    closeSync(openSync(filename, "wx", 0o600));
  } catch (error) {
    if (!isFsError(error, "EEXIST")) throw error;
  }
}

function enableWal(connection: InstanceType<typeof Database>) {
  const until = performance.now() + 1800;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      connection.exec("PRAGMA journal_mode = WAL");
      return;
    } catch (error) {
      const busy =
        isFsError(error, "SQLITE_BUSY") ||
        isFsError(error, "SQLITE_LOCKED") ||
        isFsError(error, "SQLITE_BUSY_RECOVERY");
      if (!busy || performance.now() >= until) throw error;
      // SQLite can reject a journal mode transition immediately when
      // concurrent first opens contend, even with a busy handler configured.
      // Retry only this idempotent transition, outside the migration lock.
      Atomics.wait(wait, 0, 0, 50);
    }
  }
}

export function storageCause(error: unknown) {
  const code =
    error instanceof Error && "code" in error ? error.code : undefined;
  // Use driver codes only. Exception messages can contain SQL, paths or data.
  if (typeof code === "string") {
    if (/^SQLITE_(BUSY|LOCKED)(_|$)/.test(code)) return "busy";
    if (/^SQLITE_(CORRUPT|NOTADB)(_|$)/.test(code)) return "integrity_failure";
    if (
      /^SQLITE_(READONLY|PERM|AUTH)(_|$)/.test(code) ||
      ["EPERM", "EACCES", "EROFS"].includes(code)
    )
      return "access_denied";
    if (code === "ERR_DLOPEN_FAILED") return "addon_unavailable";
    if (code === "migration_needed" || code === "schema_newer") return code;
  }
  return "unavailable";
}

export function openStorage(
  directory: string,
  mode: "read" | "write" | "existing" = "write",
  timing?: HookTiming,
): Storage {
  const opening = performance.now();
  const readOnly = mode === "read";
  ensurePrivateDirectory(directory, mode === "write");
  const filename = databaseFile(directory);
  // Create the file with private permissions before SQLite can open it.
  if (mode === "write") openPrivateFile(filename);
  verifyDatabaseFiles(filename);

  const sqlite = new Database(filename, {
    readonly: readOnly,
    fileMustExist: true,
    timeout: mode === "existing" ? 750 : 5000,
  });
  try {
    timing?.("sqliteConnection", performance.now() - opening);
    const checking = performance.now();
    sqlite.exec("PRAGMA foreign_keys = ON; PRAGMA trusted_schema = OFF");
    // WAL is a persistent file change. Refuse newer writers' schemas
    // before touching journal mode, and still recheck under the migration lock.
    if (readVersion(sqlite) > schemaVersion)
      throw Object.assign(
        new Error("This database requires a newer CtxFlow version."),
        { code: "schema_newer" },
      );
    if (mode === "write") {
      enableWal(sqlite);
      if (readVersion(sqlite) !== schemaVersion) migrate(sqlite);
    }
    const version = readVersion(sqlite);
    if (version !== schemaVersion) {
      throw Object.assign(
        new Error(
          version > schemaVersion
            ? "Upgrade CtxFlow to open this database."
            : "Run ctxflow init to migrate the database.",
        ),
        { code: version > schemaVersion ? "schema_newer" : "migration_needed" },
      );
    }
    timing?.("sqliteSchema", performance.now() - checking);
    const db = drizzle({ client: sqlite });
    const git = gitRepositories(sqlite);
    const hooks = hookRepositories(sqlite);
    const live = liveRepositories(sqlite);
    let pendingWake = false;
    const signal = join(directory, "sync.signal");
    const committed = () => {
      if (!pendingWake || sqlite.inTransaction) return;
      pendingWake = false;
      // A dedicated one-byte file gives watchers a signal after commit even
      // when the operating system coalesces SQLite WAL file notifications.
      // An unavailable signal has no bearing on the committed transaction.
      try {
        const marker = statIfPresent(signal);
        if (!marker?.isFile() || marker.size > 1) return;
        const fd = openSync(signal, "r+");
        try {
          const opened = fstatSync(fd);
          if (
            opened.isFile() &&
            opened.ino === marker.ino &&
            opened.dev === marker.dev &&
            opened.size <= 1
          )
            writeSync(fd, Buffer.from([1]), 0, 1, 0);
        } finally {
          closeSync(fd);
        }
      } catch {
        // The daemon can replay from its deadline read, with no lost events.
      }
    };
    const appended = (eventType: ContextEvent["eventType"]) => {
      if (
        eventType !== "context.created" &&
        eventType !== "context.updated" &&
        eventType !== "context.deleted"
      )
        return;
      pendingWake = true;
      committed();
    };
    const repos = makeRepositories(db, git, hooks, live, appended);
    return {
      ...repos,
      transaction: (work) => {
        const previous = pendingWake;
        try {
          const result = db.transaction(
            (tx) => {
              const result = work(
                makeRepositories(tx, git, hooks, live, appended),
              );
              if (result && typeof result === "object" && "then" in result) {
                throw new Error(
                  "Storage transactions require synchronous callbacks.",
                );
              }
              return result;
            },
            { behavior: readOnly ? "deferred" : "immediate" },
          );
          committed();
          return result;
        } catch (error) {
          // A failed savepoint may have been nested inside a valid write.
          pendingWake = previous;
          throw error;
        }
      },
      health: () => {
        if (sqlite.pragma("quick_check(1)", { simple: true }) !== "ok") {
          throw Object.assign(
            new Error(
              "SQLite integrity check failed. Preserve the database and restore a known-good backup.",
            ),
            { code: "SQLITE_CORRUPT" },
          );
        }
        return { schemaVersion: readVersion(sqlite) };
      },
      close: () => sqlite.close(),
    };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

type DrizzleDatabase = ReturnType<typeof drizzle>;
type Transaction = Parameters<Parameters<DrizzleDatabase["transaction"]>[0]>[0];

function makeRepositories(
  db: DrizzleDatabase | Transaction,
  git: ReturnType<typeof gitRepositories>,
  hooks: ReturnType<typeof hookRepositories>,
  live: ReturnType<typeof liveRepositories>,
  appended: (eventType: ContextEvent["eventType"]) => void,
): Repositories {
  // Snapshots and checkpoints retain references while redacted entries disappear
  // from every evidence reader, including duplicate matching.
  const visible = sql`not exists (select 1 from removed_context_entries where project_id = ${entries.projectId} and entry_id = ${entries.id})`;
  return {
    git,
    hooks,
    live,
    projects: {
      get(id) {
        const row = db.select().from(projects).where(eq(projects.id, id)).get();
        if (!row) return undefined;
        const { gitCommonDir: _, ...project } = row;
        return projectSchema.parse(project);
      },
      register(project) {
        const value = projectSchema.parse(project);
        return (
          db
            .insert(projects)
            .values(value)
            .onConflictDoNothing({ target: projects.id })
            .run().changes > 0
        );
      },
    },
    sessions: {
      list(projectId, branchId) {
        return db
          .select()
          .from(sessions)
          .where(
            and(
              eq(sessions.projectId, projectId),
              branchId === undefined
                ? undefined
                : or(
                    branchId === null
                      ? isNull(sessions.startingBranchId)
                      : eq(sessions.startingBranchId, branchId),
                    sql`exists (
            select 1 from context_events e where e.project_id = ${sessions.projectId} and e.session_id = ${sessions.id} and e.branch_id IS ${branchId}
          )`,
                  ),
            ),
          )
          .orderBy(
            desc(sessions.lastActivityAt),
            desc(sessions.startedAt),
            desc(sessions.id),
          )
          .all()
          .map((row) => agentSessionSchema.parse(row));
      },
      get(projectId, id) {
        const row = db
          .select()
          .from(sessions)
          .where(and(eq(sessions.projectId, projectId), eq(sessions.id, id)))
          .get();
        return row && agentSessionSchema.parse(row);
      },
      insert(session) {
        const value = agentSessionSchema.parse(session);
        git.assertAttribution(
          value.projectId,
          value.startingBranchId,
          value.worktreeId,
        );
        db.insert(sessions).values(value).run();
      },
      update(session) {
        const {
          id,
          projectId,
          providerId,
          externalSessionId,
          startedAt,
          lastActivityAt,
          endedAt,
          status,
        } = agentSessionSchema.parse(session);
        return (
          db
            .update(sessions)
            .set({ endedAt, status, lastActivityAt: lastActivityAt ?? null })
            .where(
              and(
                eq(sessions.id, id),
                eq(sessions.projectId, projectId),
                eq(sessions.providerId, providerId),
                externalSessionId === null
                  ? isNull(sessions.externalSessionId)
                  : eq(sessions.externalSessionId, externalSessionId),
                eq(sessions.startedAt, startedAt),
              ),
            )
            .run().changes > 0
        );
      },
    },
    entries: {
      get(projectId, id) {
        const row = db
          .select()
          .from(entries)
          .where(
            and(eq(entries.projectId, projectId), eq(entries.id, id), visible),
          )
          .get();
        return row && contextEntrySchema.parse(row);
      },
      insert(entry) {
        const value = contextEntrySchema.parse(entry);
        git.assertAttribution(
          value.projectId,
          value.branchId,
          value.worktreeId,
        );
        db.insert(entries).values(value).run();
      },
      findDuplicate(entry) {
        const row = db
          .select()
          .from(entries)
          .where(
            and(
              eq(entries.projectId, entry.projectId),
              visible,
              entry.sessionId
                ? eq(entries.sessionId, entry.sessionId)
                : isNull(entries.sessionId),
              entry.branchId
                ? eq(entries.branchId, entry.branchId)
                : isNull(entries.branchId),
              eq(entries.category, entry.category),
              entry.taskState
                ? eq(entries.taskState, entry.taskState)
                : isNull(entries.taskState),
              entry.scope
                ? eq(entries.scope, entry.scope)
                : isNull(entries.scope),
              eq(entries.content, entry.content),
              entry.capture
                ? eq(entries.capture, entry.capture)
                : isNull(entries.capture),
              entry.capture
                ? entry.sourceReference
                  ? eq(entries.sourceReference, entry.sourceReference)
                  : isNull(entries.sourceReference)
                : undefined,
            ),
          )
          .get();
        return row && contextEntrySchema.parse(row);
      },
      list(projectId, filters, audience, before) {
        const {
          category,
          sessionId,
          branchId,
          includeShared,
          from,
          to,
          keyword,
          limit,
          offset,
        } = filters;
        return db
          .select()
          .from(entries)
          .where(
            and(
              eq(entries.projectId, projectId),
              visible,
              branchId === undefined
                ? undefined
                : or(
                    branchId !== null
                      ? eq(entries.branchId, branchId)
                      : undefined,
                    branchId === null && !includeShared
                      ? isNull(entries.branchId)
                      : undefined,
                    includeShared
                      ? and(
                          isNull(entries.branchId),
                          or(
                            eq(entries.scope, "project"),
                            and(
                              isNull(entries.scope),
                              isNull(entries.sessionId),
                            ),
                          ),
                        )
                      : undefined,
                  ),
              // Seek strictly below the last row of a ranked page, using
              // the same time/ID pair as ORDER BY (including timestamp ties).
              before
                ? sql`(${entries.createdAt}, ${entries.id}) < (${before.createdAt}, ${before.id})`
                : undefined,
              // Ranked reads narrow the history query before pagination.
              // A legacy row with a session but no explicit scope is private.
              audience === undefined
                ? undefined
                : audience.scope === "session"
                  ? and(
                      sessionId ? eq(entries.sessionId, sessionId) : sql`0`,
                      eq(entries.scope, "session"),
                      audience.worktreeId
                        ? eq(entries.worktreeId, audience.worktreeId)
                        : isNull(entries.worktreeId),
                      audience.detachedCommit === undefined
                        ? undefined
                        : audience.detachedCommit
                          ? eq(
                              entries.commitShaAtEvent,
                              audience.detachedCommit,
                            )
                          : sql`0`,
                    )
                  : or(
                      eq(entries.scope, audience.scope),
                      and(isNull(entries.scope), isNull(entries.sessionId)),
                    ),
              category ? eq(entries.category, category) : undefined,
              sessionId ? eq(entries.sessionId, sessionId) : undefined,
              from ? gte(entries.createdAt, from) : undefined,
              to ? lte(entries.createdAt, to) : undefined,
              keyword
                ? sql`instr(lower(${entries.content}), lower(${keyword})) > 0`
                : undefined,
            ),
          )
          .orderBy(desc(entries.createdAt), desc(entries.id))
          .limit(limit)
          .offset(offset)
          .all()
          .map((row) => contextEntrySchema.parse(row));
      },
    },
    events: {
      history(
        projectId,
        branchId,
        sessionId,
        limit = 50,
        offset = 0,
        projectScopeOnly = false,
      ) {
        return db
          .select()
          .from(events)
          .where(
            and(
              eq(events.projectId, projectId),
              branchId === null
                ? isNull(events.branchId)
                : eq(events.branchId, branchId),
              sessionId ? eq(events.sessionId, sessionId) : undefined,
              projectScopeOnly
                ? or(
                    eq(events.scope, "project"),
                    and(isNull(events.scope), isNull(events.sessionId)),
                  )
                : undefined,
            ),
          )
          .orderBy(desc(events.sequence))
          .limit(limit)
          .offset(offset)
          .all()
          .map(({ sequence, ...row }) => ({
            sequence,
            event: contextEventSchema.parse(row),
          }));
      },
      sessionBranches(projectId, sessionId) {
        return db
          .selectDistinct({ branchId: events.branchId })
          .from(events)
          .where(
            and(
              eq(events.projectId, projectId),
              eq(events.sessionId, sessionId),
              or(isNull(events.scope), ne(events.scope, "project")),
            ),
          )
          .all()
          .map(({ branchId }) => branchId);
      },
      position() {
        return (
          db
            .select({ sequence: events.sequence })
            .from(events)
            .orderBy(desc(events.sequence))
            .limit(1)
            .get()?.sequence ?? 0
        );
      },
      append(event) {
        const value = contextEventSchema.parse(event);
        git.assertAttribution(
          value.projectId,
          value.branchId,
          value.worktreeId,
        );
        const inserted = db
          .insert(events)
          .values(value)
          .onConflictDoNothing({ target: events.id })
          .returning({ sequence: events.sequence })
          .get();
        if (inserted) {
          appended(value.eventType);
          return { inserted: true, sequence: inserted.sequence };
        }
        const row = db
          .select()
          .from(events)
          .where(eq(events.id, value.id))
          .get();
        if (!row) throw new Error("Could not recover the existing event.");
        // Parse both values into the schema's key order before comparing. A
        // replay of the same event succeeds, but a conflicting ID fails.
        const { sequence, ...stored } = row;
        if (
          JSON.stringify(contextEventSchema.parse(stored)) !==
          JSON.stringify(value)
        ) {
          throw new Error("An event ID already identifies a different event.");
        }
        return { inserted: false, sequence };
      },
      list(projectId, after, limit) {
        return db
          .select()
          .from(events)
          .where(
            and(eq(events.projectId, projectId), gt(events.sequence, after)),
          )
          .orderBy(events.sequence)
          .limit(limit)
          .all()
          .map(({ sequence, ...row }) => ({
            sequence,
            event: contextEventSchema.parse(row),
          }));
      },
    },
    snapshots: {
      get(projectId, id) {
        const row = db
          .select()
          .from(snapshots)
          .where(and(eq(snapshots.projectId, projectId), eq(snapshots.id, id)))
          .get();
        if (!row) return undefined;
        const members = db
          .select({ id: snapshotEntries.entryId })
          .from(snapshotEntries)
          .where(
            and(
              eq(snapshotEntries.projectId, projectId),
              eq(snapshotEntries.snapshotId, id),
            ),
          )
          .orderBy(snapshotEntries.position)
          .all();
        return snapshotSchema.parse({
          ...row,
          details: row.details ?? undefined,
          contextEntryIds: members.map((item) => item.id),
        });
      },
      insert(snapshot) {
        const { contextEntryIds, ...value } = snapshotSchema.parse(snapshot);
        // A member can fail the project-scoped foreign key. Roll back the
        // snapshot as well as members already written in this transaction.
        db.transaction((tx) => {
          tx.insert(snapshots).values(value).run();
          for (const [position, entryId] of contextEntryIds.entries()) {
            tx.insert(snapshotEntries)
              .values({
                snapshotId: value.id,
                projectId: value.projectId,
                entryId,
                position,
              })
              .run();
          }
        });
      },
    },
    handoffs: {
      list(projectId, { branchId, sessionId, limit, offset = 0, scopedOnly }) {
        return db
          .select()
          .from(handoffs)
          .where(
            and(
              eq(handoffs.projectId, projectId),
              branchId === undefined
                ? undefined
                : branchId
                  ? eq(handoffs.sourceBranchId, branchId)
                  : isNull(handoffs.sourceBranchId),
              sessionId ? eq(handoffs.sourceSessionId, sessionId) : undefined,
              scopedOnly
                ? and(
                    ne(handoffs.status, "cancelled"),
                    sql`${handoffs.details} IS NOT NULL`,
                  )
                : undefined,
            ),
          )
          .orderBy(desc(handoffs.createdAt), desc(handoffs.id))
          .limit(limit)
          .offset(offset)
          .all()
          .map(({ sourceBranchId: _, ...row }) =>
            handoffSchema.parse({ ...row, details: row.details ?? undefined }),
          );
      },
      get(projectId, id) {
        const row = db
          .select()
          .from(handoffs)
          .where(and(eq(handoffs.projectId, projectId), eq(handoffs.id, id)))
          .get();
        if (!row) return undefined;
        const { sourceBranchId: _, ...value } = row;
        return handoffSchema.parse({
          ...value,
          details: value.details ?? undefined,
        });
      },
      insert(handoff) {
        const value = handoffSchema.parse(handoff);
        git.assertAttribution(value.projectId, value.details?.branchId);
        db.insert(handoffs)
          .values({ ...value, sourceBranchId: value.details?.branchId ?? null })
          .run();
      },
    },
  };
}
