import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  BranchContext,
  ContextWorkflow,
  initializeProject,
  removeContextEvidence,
} from "@ctxflow/context-engine";
import { contextEntrySchema, now, recordVersion } from "@ctxflow/core";
import { openStorage } from "@ctxflow/storage";
import { afterEach, beforeEach, expect, it } from "vitest";
import { cliPath, fixture } from "./fixture.js";

let f: ReturnType<typeof fixture>;
let reader: ContextWorkflow;
beforeEach(() => {
  f = fixture();
  reader = new ContextWorkflow(f.project, f.data);
});
afterEach(() => f.clean());
function git(...args: string[]) {
  execFileSync("git", args, { cwd: f.project, env: f.env, windowsHide: true });
}
function initGit() {
  git("init", "-q", "-b", "main");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--no-gpg-sign",
    "--allow-empty",
    "-qm",
    "seed",
  );
  initializeProject(f.project, f.data);
}
function session() {
  const store = openStorage(f.data);
  try {
    return new BranchContext(store, f.data).startSession(f.project, "codex").id;
  } finally {
    store.close();
  }
}

it("balances older decisions, constraints, pending tasks, hints and stable ties", () => {
  const project = initializeProject(f.project, f.data);
  const store = openStorage(f.data);
  const at = now();
  try {
    store.transaction((tx) => {
      // Equal times and a flood of recent changes exercise stable ID ties
      // and independent category windows without relying on wall-clock sleeps.
      for (let i = 0; i < 80; i++) {
        const category =
          i === 0
            ? "decision"
            : i === 1
              ? "constraint"
              : i < 4
                ? "task"
                : i === 4
                  ? "issue"
                  : i === 5
                    ? "handoff_note"
                    : i === 6
                      ? "progress"
                      : "file_change";
        const timestamp = new Date(
          Date.parse(at) + Math.min(i, 8),
        ).toISOString();
        tx.entries.insert(
          contextEntrySchema.parse({
            projectId: project.id,
            id: randomUUID(),
            category,
            scope: "project",
            schemaVersion: recordVersion,
            createdAt: timestamp,
            updatedAt: timestamp,
            content:
              i === 0 ? "Rotate access cookies" : `Inspect component ${i}`,
            taskState: i === 2 ? "pending" : i === 3 ? "completed" : null,
            sourceReference: i === 4 ? "src/worker.ts:12" : null,
          }),
        );
      }
    });
  } finally {
    store.close();
  }
  const results = reader.retrieve();
  expect(results).toEqual(reader.retrieve({ query: "" }));
  expect(results.entries[0]?.taskState).toBe("pending");
  expect(results.entries.slice(0, 3).map((e) => e.category)).toContain(
    "constraint",
  );
  expect(
    reader.retrieve({ query: "ROTATE cookies", limit: 1 }).entries[0]?.category,
  ).toBe("decision");
  expect(
    reader.retrieve({ files: ["src\\worker.ts"] }).entries[0]?.category,
  ).toBe("issue");
  expect(reader.retrieve({ category: "handoff_note" }).entries).toHaveLength(1);
  const changes = reader.retrieve({
    category: "file_change",
    limit: 50,
    maxTokens: 8192,
  });
  expect(changes.entries).toHaveLength(32);
  expect(changes).toEqual(
    reader.retrieve({ category: "file_change", limit: 50, maxTokens: 8192 }),
  );
}, 60000);

it("groups exact evidence with attribution and resolves only explicit decision links", () => {
  const project = initializeProject(f.project, f.data);
  const common = {
    category: "decision",
    content: "Allow retries",
    sourceReference: "src/http/client/retry-policy.ts",
  } as const;
  const first = reader.capture(common).entry;
  const duplicate = reader.capture({ ...common, source: "codex" }).entry;
  const small = reader.retrieve({ maxTokens: 128, category: "decision" });
  expect(small.entries[0]?.content).toBe("Allow retries");
  expect(small.entries[0]?.omittedDuplicates).toBe(1);
  const other = reader.capture({
    ...common,
    content: "Never allow retries",
  }).entry;
  const choices = reader.retrieve({ explain: true }).entries;
  expect(choices).toHaveLength(2);
  expect(
    choices.every((e) => e.possibleConflict && e.verification === "reported"),
  ).toBe(true);
  const group = choices.find((e) => e.duplicates === 1);
  expect([group?.id, group?.also?.[0]?.id].sort()).toEqual(
    [first.id, duplicate.id].sort(),
  );
  const replacement = reader.capture({
    ...common,
    content: "Retry once",
    sourceReference: `supersedes:${other.id}`,
  }).entry;
  const active = reader.retrieve({ explain: true });
  expect(active.entries).toHaveLength(2);
  expect(active.entries.find((e) => e.id === replacement.id)?.replaces).toBe(
    other.id,
  );
  expect(active.entries.some((e) => e.id === other.id)).toBe(false);
  const store = openStorage(f.data);
  try {
    expect(store.entries.get(project.id, other.id)).toEqual(other);
    expect(removeContextEvidence(store, project.id, other.id)).toBe(true);
  } finally {
    store.close();
  }
  const after = JSON.stringify(
    reader.retrieve({ query: "never", explain: true }),
  );
  expect(after).toContain("unresolvedReplacement");
  expect(after).not.toContain(other.id);
  expect(after).not.toContain(other.content);
}, 60000);

it("counts escaped JSON, withholds whole statements and keeps safe provenance", () => {
  initializeProject(f.project, f.data);
  const entry = reader.capture({
    category: "issue",
    content: '大"\\'.repeat(1800) + " unless offline",
    sourceReference: "src/cache.ts",
  }).entry;
  for (const maxTokens of [128, 192, 512, 2048, 8192]) {
    const result = reader.retrieve({ maxTokens, explain: true });
    const bytes = Buffer.byteLength(JSON.stringify(result) + "\n");
    expect(result.estimatedTokens).toBe(Math.ceil(bytes / 4));
    expect(bytes).toBeLessThanOrEqual(maxTokens * 4);
    expect(result.entries[0]).toMatchObject({
      id: entry.id,
      category: entry.category,
      source: "manual",
      sourceReference: entry.sourceReference,
      scope: "project",
      content: result.truncated ? null : entry.content,
      abbreviated: result.truncated,
    });
    expect(result.truncated).toBe(maxTokens !== 8192);
  }
}, 60000);

it("keeps linked worktree sessions private even with a matching path and query", () => {
  initGit();
  const shared = reader.capture({
    category: "constraint",
    content: "Shared rule",
    scope: "project",
  }).entry;
  const local = reader.capture({
    category: "decision",
    content: "Main only",
    scope: "branch",
    sourceReference: "src/main.ts",
  }).entry;
  const sessionId = session();
  const privateEntry = reader.capture({
    category: "decision",
    content: "Private main",
    scope: "session",
    sessionId,
  }).entry;
  const query = { query: "main", files: ["src/main.ts"], explain: true };
  expect(JSON.stringify(reader.retrieve(query))).not.toContain(privateEntry.id);
  expect(
    reader
      .retrieve(query, sessionId)
      .entries.some((e) => e.id === privateEntry.id),
  ).toBe(true);
  expect(() =>
    new ContextWorkflow(f.project, f.data, undefined, "claude-code").retrieve(
      query,
      sessionId,
    ),
  ).toThrow(/session/);
  const side = join(f.base, "side");
  git("worktree", "add", "-q", "-b", "other", side);
  const other = new ContextWorkflow(side, f.data);
  other.capture({
    category: "decision",
    content: "Side only",
    scope: "branch",
    sourceReference: `supersedes:${local.id}`,
  });
  expect(() => other.retrieve(query, sessionId)).toThrow(/session/);
  const result = other.retrieve(query);
  expect(result.entries).toHaveLength(2);
  expect(result.entries.some((e) => e.id === shared.id)).toBe(true);
  for (const id of [privateEntry.id, local.id])
    expect(JSON.stringify(result)).not.toContain(id);
  expect(JSON.stringify(reader.retrieve(query))).not.toContain("Side only");
  git("switch", "--detach", "-q");
  expect(reader.retrieve(query, sessionId).entries.map((e) => e.id)).toEqual([
    shared.id,
  ]);
}, 120000);

it("excludes archived history after an observed deletion and recreation", () => {
  initGit();
  git("switch", "-qc", "topic");
  const old = reader.capture({
    category: "decision",
    content: "Old topic",
  }).entry;
  git("switch", "-q", "main");
  git("branch", "-D", "topic");
  reader.capture({ category: "progress", content: "Observed deletion" });
  git("switch", "-qc", "topic");
  const next = reader.capture({
    category: "decision",
    content: "New topic",
  }).entry;
  expect(next.branchId).not.toBe(old.branchId);
  expect(
    reader.retrieve({ query: "Old topic" }).entries.map((e) => e.id),
  ).toEqual([next.id]);
}, 90000);

it("reads offline without changing snapshots, handoffs or event positions", () => {
  const project = initializeProject(f.project, f.data);
  const entry = reader.capture({
    category: "decision",
    content: "Review handoff",
  }).entry;
  const { snapshot, handoff } = reader.handoff({ targetProvider: "codex" });
  const before = reader.resume({ handoffId: handoff.id });
  const store = openStorage(f.data, "read");
  try {
    const position = store.events.position();
    const output = execFileSync(
      process.execPath,
      [cliPath, "context", "--ranked", "--explain"],
      { cwd: f.project, env: f.env, encoding: "utf8", windowsHide: true },
    );
    expect(output).toContain(entry.id);
    expect(output).toContain("Score");
    expect(store.events.position()).toBe(position);
    expect(store.entries.get(project.id, entry.id)).toEqual(entry);
    expect(store.health().schemaVersion).toBe(5);
  } finally {
    store.close();
  }
  expect(reader.resume({ handoffId: handoff.id })).toEqual(before);
  expect(JSON.stringify(reader.getSnapshot(snapshot.id))).toContain(entry.id);
}, 60000);

it("rejects unsafe hints and credentials without printing legacy secrets or query values", () => {
  const project = initializeProject(f.project, f.data);
  const secret = "password=synthetic-never-print";
  const store = openStorage(f.data);
  try {
    // Simulate rows written before credential checks, bypassing normal ingest.
    for (const field of ["content", "sourceReference"]) {
      store.entries.insert(
        contextEntrySchema.parse({
          projectId: project.id,
          id: randomUUID(),
          category: "decision",
          scope: "project",
          schemaVersion: 1,
          createdAt: now(),
          updatedAt: now(),
          content: "safe",
          [field]: secret,
        }),
      );
    }
  } finally {
    store.close();
  }
  expect(reader.retrieve({ explain: true }).entries).toEqual([]);
  for (const file of [
    "../other.ts",
    "/absolute.ts",
    "C:\\absolute.ts",
    ".env",
    "src/token.ts?" + secret,
  ])
    expect(() => reader.retrieve({ files: [file] })).toThrow(/hint/);
  for (const args of [
    ["--query", secret],
    ["--ranked", "--branch", "elsewhere"],
    ["--file", ".env"],
  ]) {
    const result = spawnSync(process.execPath, [cliPath, "context", ...args], {
      cwd: f.project,
      env: f.env,
      encoding: "utf8",
      windowsHide: true,
    });
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).not.toContain(secret);
  }
}, 60000);
