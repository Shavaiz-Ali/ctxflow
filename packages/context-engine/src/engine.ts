import { randomUUID } from "node:crypto";
import {
  type ContextEntry,
  type ContextFilters,
  type ContextInput,
  type ContextSnapshot,
  contextEntrySchema,
  contextFilterSchema,
  hasSensitiveValue,
  id,
  now,
  recordVersion,
} from "@ctxflow/core";
import type { Storage } from "@ctxflow/storage";
import { createEvent, LocalEventBus } from "@ctxflow/sync";
import { ContextError } from "./project.js";

/** Redact the evidence and append its audit event in the same transaction. */
export function removeContextEvidence(
  storage: Storage,
  projectId: string,
  entryId: string,
): boolean {
  return storage.transaction((tx) => {
    const entry = tx.entries.get(projectId, entryId);
    if (!entry || !tx.hooks.redact(projectId, entryId, now())) return false;
    const {
      branchId,
      worktreeId,
      branchNameAtEvent,
      commitShaAtEvent,
      scope,
      sessionId,
    } = entry;
    tx.events.append(
      createEvent({
        projectId,
        sessionId,
        branchId,
        worktreeId,
        branchNameAtEvent,
        commitShaAtEvent,
        scope,
        eventType: "context.deleted",
        payload: { contextEntryId: entryId },
      }),
    );
    return true;
  });
}

export class ContextEngine {
  constructor(private readonly storage: Storage) {}

  /** Store one entry and its creation event together, or return the matching entry. */
  ingest(input: ContextInput): { entry: ContextEntry; duplicate: boolean } {
    const time = now();
    const entry = contextEntrySchema.parse({
      ...input,
      id: randomUUID(),
      createdAt: time,
      updatedAt: time,
      schemaVersion: recordVersion,
    });
    // Reject credential-like content before opening the write transaction.
    // Return a static error so CLI, MCP and hook logs cannot echo the value.
    if (
      hasSensitiveValue(entry.content) ||
      (entry.sourceReference && hasSensitiveValue(entry.sourceReference))
    )
      throw new ContextError(
        "Context contains a possible credential. Remove it from the content or source reference.",
      );
    const { branchId, worktreeId, branchNameAtEvent, commitShaAtEvent, scope } =
      entry;
    if (
      (scope === "branch" && !branchId) ||
      (scope === "project" && branchId) ||
      (scope === "session" && !entry.sessionId)
    ) {
      throw new Error("Context attribution does not match its scope.");
    }
    if (entry.taskState && entry.category !== "task")
      throw new Error("Task status is only supported on task entries.");
    return this.storage.transaction((tx) => {
      if (!tx.projects.get(entry.projectId))
        throw new Error("Register the project before adding context.");
      if (
        entry.sessionId &&
        !tx.sessions.get(entry.projectId, entry.sessionId)
      ) {
        throw new Error("The session does not belong to this project.");
      }
      const existing = tx.entries.findDuplicate(entry);
      if (existing) return { entry: existing, duplicate: true };
      tx.entries.insert(entry);
      new LocalEventBus(tx.events).publish(
        createEvent({
          branchId,
          worktreeId,
          branchNameAtEvent,
          commitShaAtEvent,
          scope,
          projectId: entry.projectId,
          sessionId: entry.sessionId,
          eventType: "context.created",
          payload: { contextEntryId: entry.id },
        }),
      );
      return { entry, duplicate: false };
    });
  }

  list(projectId: string, filters: ContextFilters = {}): ContextEntry[] {
    return this.storage.entries.list(
      id.parse(projectId),
      contextFilterSchema.parse({ branchId: null, ...filters }),
    );
  }

  /** Capture the current order of entry IDs in the requested result page. */
  createSnapshot(
    projectId: string,
    filters: ContextFilters = {},
  ): ContextSnapshot {
    const project = id.parse(projectId);
    const query = contextFilterSchema.parse({ branchId: null, ...filters });
    return this.storage.transaction((tx) => {
      if (!tx.projects.get(project))
        throw new Error("Register the project before taking a snapshot.");
      const snapshot: ContextSnapshot = {
        id: randomUUID(),
        projectId: project,
        contextEntryIds: tx.entries.list(project, query).map(({ id }) => id),
        createdAt: now(),
        schemaVersion: recordVersion,
      };
      tx.snapshots.insert(snapshot);
      new LocalEventBus(tx.events).publish(
        createEvent({
          projectId: project,
          branchId: query.branchId ?? null,
          scope: query.branchId ? "branch" : "project",
          sessionId: null,
          eventType: "snapshot.created",
          payload: { snapshotId: snapshot.id },
        }),
      );
      return snapshot;
    });
  }

  getSnapshot(
    projectId: string,
    snapshotId: string,
  ): ContextSnapshot | undefined {
    return this.storage.snapshots.get(
      id.parse(projectId),
      id.parse(snapshotId),
    );
  }
}
