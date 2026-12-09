import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ContextEngine, initializeProject } from "@ctxflow/context-engine";
import { contextEntrySchema, now } from "@ctxflow/core";
import { databaseFile, openStorage, schemaVersion } from "@ctxflow/storage";
import { createEvent, LocalEventBus } from "@ctxflow/sync";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixture } from "./fixture.js";

let env: ReturnType<typeof fixture>;
beforeEach(() => {
  env = fixture();
});
afterEach(() => env.clean());

describe("SQLite and context", () => {
  it("initializes and reopens a versioned database", () => {
    const project = initializeProject(env.project, env.data);
    expect(initializeProject(env.project, env.data)).toEqual(project);
    const db = openStorage(env.data, "read");
    try {
      expect(db.health()).toEqual({ schemaVersion });
      expect(db.projects.get(project.id)).toEqual(project);
      expect(new LocalEventBus(db.events).read(project.id)).toHaveLength(1);
      if (process.platform !== "win32")
        expect(statSync(databaseFile(env.data)).mode & 0o777).toBe(0o600);
    } finally {
      db.close();
    }
  });

  it("leaves a database from a newer migration version intact", () => {
    openStorage(env.data).close();
    const db = new DatabaseSync(databaseFile(env.data));
    try {
      db.exec("PRAGMA user_version = 999");
      expect(() => openStorage(env.data)).toThrow(/newer CtxFlow/);
      expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(999);
    } finally {
      db.close();
    }
  });

  it("validates, filters, de-duplicates and snapshots project context", () => {
    const one = initializeProject(env.project, env.data);
    const two = initializeProject(env.base, env.data);
    const db = openStorage(env.data);
    try {
      const engine = new ContextEngine(db);
      const sessionId = randomUUID();
      db.sessions.insert({
        id: sessionId,
        providerId: "codex",
        projectId: one.id,
        externalSessionId: "example-1",
        startedAt: now(),
        endedAt: null,
        status: "active",
      });
      const input = {
        projectId: one.id,
        category: "decision" as const,
        content: "  Use SQLite.  ",
        sessionId,
      };
      const { entry, duplicate } = engine.ingest(input);
      expect(duplicate).toBe(false);
      expect(contextEntrySchema.parse(entry).content).toBe("Use SQLite.");
      expect(engine.ingest({ ...input, sourceReference: "notes.md" })).toEqual({
        entry,
        duplicate: true,
      });
      engine.ingest({
        projectId: two.id,
        category: "task",
        content: "SQLite in a separate project",
      });
      engine.ingest({
        projectId: one.id,
        category: "task",
        content: "Plan migration",
      });
      expect(
        engine.list(one.id, {
          category: "decision",
          sessionId,
          keyword: "SQLITE",
          from: entry.createdAt,
          to: entry.createdAt,
        }),
      ).toEqual([entry]);
      expect(engine.list(one.id, { keyword: "%" })).toEqual([]);
      expect(engine.list(one.id, { sessionId, offset: 1 })).toEqual([]);
      expect(engine.list(two.id, { category: "decision" })).toEqual([]);
      expect(() => engine.ingest({ ...input, projectId: two.id })).toThrow(
        /does not belong/,
      );
      expect(() => engine.ingest({ ...input, content: "  " })).toThrow();
      expect(() => engine.list(one.id, { limit: 201 })).toThrow();

      const snapshot = engine.createSnapshot(one.id, { sessionId });
      expect(snapshot.contextEntryIds).toEqual([entry.id]);
      expect(engine.getSnapshot(one.id, snapshot.id)).toEqual(snapshot);
      expect(engine.getSnapshot(two.id, snapshot.id)).toBeUndefined();
      const invalidSnapshotId = randomUUID();
      expect(() =>
        db.snapshots.insert({
          ...snapshot,
          id: invalidSnapshotId,
          projectId: two.id,
        }),
      ).toThrow();
      expect(db.snapshots.get(two.id, invalidSnapshotId)).toBeUndefined();
      const handoff = {
        id: randomUUID(),
        projectId: one.id,
        sourceSessionId: sessionId,
        destinationSessionId: null,
        snapshotId: snapshot.id,
        status: "pending" as const,
        createdAt: now(),
      };
      db.handoffs.insert(handoff);
      expect(db.handoffs.get(one.id, handoff.id)).toEqual(handoff);
      expect(db.handoffs.get(two.id, handoff.id)).toBeUndefined();
      expect(() =>
        db.handoffs.insert({ ...handoff, id: randomUUID(), projectId: two.id }),
      ).toThrow();
    } finally {
      db.close();
    }
  });

  it("replays events in insertion order and rolls back failed transactions", () => {
    const project = initializeProject(env.project, env.data);
    const db = openStorage(env.data);
    try {
      const bus = new LocalEventBus(db.events);
      const contextEntryId = randomUUID();
      const first = createEvent({
        projectId: project.id,
        sessionId: null,
        eventType: "context.created",
        payload: { contextEntryId },
      });
      const second = {
        ...createEvent({
          projectId: project.id,
          sessionId: null,
          eventType: "context.updated",
          payload: { contextEntryId },
        }),
        timestamp: "2000-01-01T00:00:00.000Z",
      };
      const result = bus.publish(first);
      expect(bus.publish(first)).toEqual({ ...result, inserted: false });
      expect(() =>
        bus.publish({ ...first, timestamp: second.timestamp }),
      ).toThrow(/different event/);
      bus.publish(second);
      expect(
        bus.read(project.id, result.sequence).map((row) => row.event.id),
      ).toEqual([second.id]);
      expect(() =>
        db.transaction((tx) => {
          tx.events.append({ ...first, id: randomUUID() });
          throw new Error("rollback");
        }),
      ).toThrow("rollback");
      expect(bus.read(project.id).map(({ event }) => event.eventType)).toEqual([
        "project.registered",
        "context.created",
        "context.updated",
      ]);
      expect(statSync(join(env.data, "context.sqlite")).isFile()).toBe(true);
    } finally {
      db.close();
    }
  });
});
