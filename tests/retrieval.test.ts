import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  BranchContext,
  ContextWorkflow,
  initializeProject,
  removeContextEvidence,
  resolveProject,
  retrieveContext,
} from "@ctxflow/context-engine";
import { contextEntrySchema, now, recordVersion } from "@ctxflow/core";
import { openStorage } from "@ctxflow/storage";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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

it("recalls an older decision behind 159 newer decisions in the same scope", () => {
  const project = initializeProject(f.project, f.data);
  const store = openStorage(f.data);
  const key = (i: number) =>
    `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
  try {
    store.transaction((tx) => {
      for (let i = 0; i < 160; i++) {
        // Fixed times, including ties, make the first row the oldest by ID.
        const at = new Date(
          Date.UTC(2025, 0, 1) + Math.floor(i / 3) * 1000,
        ).toISOString();
        tx.entries.insert(
          contextEntrySchema.parse({
            id: key(i),
            projectId: project.id,
            category: "decision",
            scope: "project",
            createdAt: at,
            updatedAt: at,
            schemaVersion: recordVersion,
            content:
              i === 0
                ? "Keep Zürich webhook retries idempotent"
                : `Set retries for component ${i}`,
            sourceReference: i === 0 ? "src/notify.ts:17:4" : null,
          }),
        );
      }
    });
  } finally {
    store.close();
  }
  const options = { category: "decision", maxTokens: 8192, limit: 50 } as const;
  const recent = reader.retrieve(options);
  expect(recent.entries.map((e) => e.id)).toEqual(
    Array.from({ length: 32 }, (_, i) => key(159 - i)),
  );
  expect(reader.retrieve({ ...options, query: "  " })).toEqual(recent);
  const query = {
    ...options,
    query: "ZÜRICH retries",
    explain: true,
    maxTokens: 256,
  };
  const result = reader.retrieve(query);
  expect(result.entries[0]?.id).toBe(key(0));
  expect(result).toEqual(reader.retrieve(query));
  expect(Buffer.byteLength(JSON.stringify(result) + "\n")).toBeLessThanOrEqual(
    1024,
  );
  expect(
    reader.retrieve({ ...options, files: ["src/notify.ts"] }).entries[0]?.id,
  ).toBe(key(0));
  expect(reader.retrieve({ ...options, query: "unrelated" })).toEqual(recent);
}, 60000);

it("bounds history reads and short-circuits equally strong matches", () => {
  initializeProject(f.project, f.data);
  const project = resolveProject(f.project, f.data);
  const store = openStorage(f.data);
  try {
    store.transaction((tx) => {
      // Two more rows than the search horizon. The answer at position 512
      // is eligible, and the one at position 513 must remain outside.
      for (let i = 1; i <= 514; i++) {
        const at = new Date(Date.UTC(2025, 0, 1) - i * 1000).toISOString();
        tx.entries.insert(
          contextEntrySchema.parse({
            id: randomUUID(),
            projectId: project.id,
            category: "decision",
            scope: "project",
            createdAt: at,
            updatedAt: at,
            schemaVersion: recordVersion,
            content: `Limit retries for module ${i}`,
          }),
        );
      }
    });
    function measure(query: string) {
      let read = 0;
      const result = store.transaction((tx) =>
        retrieveContext(
          {
            ...tx,
            entries: {
              ...tx.entries,
              list(...args) {
                const rows = tx.entries.list(...args);
                read += rows.length;
                return rows;
              },
            },
          },
          project,
          { query, category: "decision", maxTokens: 8192, limit: 50 },
        ),
      );
      return { read, entries: result.entries };
    }
    expect(measure("").read).toBe(32);
    const deep = measure("512");
    expect(deep.read).toBe(512);
    expect(deep.entries[0]?.content).toBe("Limit retries for module 512");
    expect(measure("513").entries).toHaveLength(32);
    const common = measure("retries");
    expect(common.read).toBeLessThan(512);
    expect(common.entries).toHaveLength(48);
  } finally {
    store.close();
  }
}, 60000);

it("applies scope, forgetting, credentials and replacements on historical pages", () => {
  initGit();
  const sessionId = session();
  const another = session();
  const foreign = initializeProject(f.base, f.data);
  const hidden = new ContextWorkflow(f.base, f.data).capture({
    category: "decision",
    content: "Private lighthouse outside",
    scope: "project",
  }).entry;
  const local = reader.capture({
    category: "decision",
    content: "Visible lighthouse",
    scope: "branch",
  }).entry;
  const privateRow = reader.capture({
    category: "decision",
    content: "Session lighthouse",
    scope: "session",
    sessionId,
  }).entry;
  const otherSession = reader.capture({
    category: "decision",
    content: "Private lighthouse session",
    scope: "session",
    sessionId: another,
  }).entry;
  const old = reader.capture({
    category: "decision",
    content: "Obsolete lighthouse",
    scope: "branch",
  }).entry;
  reader.capture({
    category: "decision",
    content: "Use a beacon instead",
    scope: "branch",
    sourceReference: `supersedes:${old.id}`,
  });
  const forgotten = reader.capture({
    category: "decision",
    content: "Forgotten lighthouse",
    scope: "branch",
  }).entry;
  const store = openStorage(f.data);
  try {
    expect(foreign.id).not.toBe(local.projectId);
    expect(removeContextEvidence(store, local.projectId, forgotten.id)).toBe(
      true,
    );
    store.transaction((tx) => {
      // Push every matching record into the older page. Even a full session
      // page must use the original worktree, branch and provider predicates.
      for (const entry of [local, privateRow]) {
        for (let i = 0; i < 65; i++) {
          const at = new Date(
            Date.parse(entry.createdAt) + 60000 + i,
          ).toISOString();
          tx.entries.insert({
            ...entry,
            id: randomUUID(),
            createdAt: at,
            updatedAt: at,
            content:
              i === 0 ? "lighthouse password=synthetic-only" : `Unrelated ${i}`,
          });
        }
      }
    });
  } finally {
    store.close();
  }
  const query = {
    category: "decision",
    query: "lighthouse",
    explain: true,
  } as const;
  const result = reader.retrieve(query, sessionId);
  expect(
    result.entries
      .slice(0, 2)
      .map((e) => e.id)
      .sort(),
  ).toEqual([local.id, privateRow.id].sort());
  const text = JSON.stringify(result);
  for (const id of [
    hidden.id,
    otherSession.id,
    forgotten.id,
    old.id,
    "synthetic-only",
  ])
    expect(text).not.toContain(id);
  expect(JSON.stringify(reader.retrieve(query))).not.toContain(privateRow.id);
  git("switch", "-qc", "sibling");
  const sibling = reader.capture({
    category: "decision",
    content: "Sibling rule",
    scope: "branch",
  }).entry;
  const changed = reader.retrieve(query, sessionId);
  expect(changed.entries.map((e) => e.id)).toEqual([sibling.id]);
}, 120000);

// Pin capture times without sleeps. The newest duplicate represents its
// group in the ranked view, but each relationship points to a specific ID.
it("validates replacement chronology against the referenced duplicate", () => {
  const project = initializeProject(f.project, f.data);
  const original = {
    category: "decision",
    content: "Use polling",
    sourceReference: "transport",
  } as const;
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(Date.UTC(2030, 0, 1));
    const a = reader.capture(original).entry;
    vi.setSystemTime(Date.UTC(2030, 0, 2));
    const b = reader.capture({
      category: "decision",
      content: "Use a stream",
      sourceReference: `supersedes:${a.id}`,
    }).entry;
    expect(reader.retrieve().entries).toMatchObject([
      { id: b.id, replaces: a.id },
    ]);
    vi.setSystemTime(Date.UTC(2030, 0, 3));
    const c = reader.capture({ ...original, source: "codex" }).entry;
    const active = reader.retrieve({ explain: true });
    expect(active.entries).toMatchObject([{ id: b.id, replaces: a.id }]);
    expect(active).toEqual(reader.retrieve({ explain: true }));
    const store = openStorage(f.data);
    try {
      for (const row of [a, b, c])
        expect(store.entries.get(project.id, row.id)).toEqual(row);
      expect(removeContextEvidence(store, project.id, a.id)).toBe(true);
    } finally {
      store.close();
    }
    // An identical surviving record cannot stand in for a forgotten target.
    const remaining = reader.retrieve({ explain: true });
    expect(JSON.stringify(remaining)).not.toContain(a.id);
    expect(remaining.entries.find((row) => row.id === b.id)).toMatchObject({
      unresolvedReplacement: true,
      sourceReference: null,
    });
    expect(remaining.entries.find((row) => row.id === c.id)).toMatchObject({
      source: "codex",
      duplicates: 0,
    });
  } finally {
    vi.useRealTimers();
  }
}, 60000);

it("rejects invalid, cyclic and forward links even when an older duplicate exists", () => {
  const project = initializeProject(f.project, f.data);
  const store = openStorage(f.data);
  const earlier = randomUUID(),
    future = randomUUID(),
    one = randomUUID(),
    two = randomUUID(),
    self = randomUUID();
  try {
    store.transaction((tx) => {
      // Raw rows allow malformed cycles and references that predate their targets.
      function insert(
        id: string,
        day: number,
        content: string,
        target?: string,
      ) {
        const at = new Date(Date.UTC(2025, 0, day)).toISOString();
        tx.entries.insert(
          contextEntrySchema.parse({
            id,
            projectId: project.id,
            category: "decision",
            scope: "project",
            createdAt: at,
            updatedAt: at,
            schemaVersion: recordVersion,
            content,
            sourceReference: target ? `supersedes:${target}` : null,
          }),
        );
      }
      insert(earlier, 1, "same content");
      insert(randomUUID(), 2, "forward", future);
      insert(future, 3, "same content");
      insert(one, 4, "left", two);
      insert(two, 4, "right", one);
      insert(self, 4, "self", self);
      insert(randomUUID(), 4, "malformed", "invalid");
    });
  } finally {
    store.close();
  }
  const { entries } = reader.retrieve({ explain: true });
  expect(entries).toHaveLength(6);
  expect(entries.find((e) => e.id === future)).toMatchObject({
    duplicates: 1,
    also: [{ id: earlier }],
  });
  for (const row of entries.filter((e) => e.id !== future)) {
    expect(row).toMatchObject({
      unresolvedReplacement: true,
      sourceReference: null,
    });
    expect(row.replaces).toBeUndefined();
  }
}, 60000);

it("marks every active provenance group in a conflicting reference bucket", () => {
  const project = initializeProject(f.project, f.data);
  const store = openStorage(f.data);
  const legacy = randomUUID(),
    other = randomUUID(),
    first = randomUUID(),
    latest = randomUUID();
  try {
    store.transaction((tx) => {
      // Newest first this gives reported X (two origins), reported Y and
      // legacy X. The legacy row agrees with the first group but not the second.
      function insert(
        id: string,
        day: number,
        content: string,
        source?: string,
      ) {
        const at = new Date(Date.UTC(2025, 0, day)).toISOString();
        tx.entries.insert(
          contextEntrySchema.parse({
            id,
            projectId: project.id,
            category: "decision",
            scope: "project",
            createdAt: at,
            updatedAt: at,
            schemaVersion: source ? recordVersion : 1,
            content,
            sourceReference: "retry-policy",
            capture: source
              ? {
                  source,
                  provider: null,
                  observedBranch: null,
                  observedCommit: null,
                  branchOverride: false,
                  verification: "reported",
                }
              : null,
          }),
        );
      }
      insert(legacy, 1, "Allow retries");
      insert(other, 2, "Never retry", "manual");
      insert(first, 3, "Allow retries", "manual");
      insert(latest, 4, "Allow retries", "codex");
    });
    const result = reader.retrieve({ explain: true });
    expect(result.entries).toHaveLength(3);
    expect(result.entries.every((e) => e.possibleConflict)).toBe(true);
    expect(result.entries[0]).toMatchObject({
      id: latest,
      source: "codex",
      also: [{ id: first, source: "manual" }],
    });
    expect(result).toEqual(reader.retrieve({ explain: true }));
    expect(removeContextEvidence(store, project.id, other)).toBe(true);
    const same = reader.retrieve({ explain: true });
    expect(same.entries.map((row) => row.id)).toEqual([latest, legacy]);
    expect(same.entries.every((row) => !row.possibleConflict)).toBe(true);
    expect(JSON.stringify(same)).not.toContain(other);
  } finally {
    store.close();
  }
}, 60000);

it("keeps conflicts and replacement targets within the same scope", () => {
  initGit();
  const shared = reader.capture({
    category: "decision",
    scope: "project",
    content: "Use TCP",
    sourceReference: "transport",
  }).entry;
  reader.capture({
    category: "decision",
    scope: "branch",
    content: "Use UDP",
    sourceReference: "transport",
  });
  const invalid = reader.capture({
    category: "decision",
    scope: "branch",
    content: "Use QUIC",
    sourceReference: `supersedes:${shared.id}`,
  }).entry;
  const result = reader.retrieve({ explain: true });
  expect(result.entries).toHaveLength(3);
  expect(result.entries.every((e) => !e.possibleConflict && !e.replaces)).toBe(
    true,
  );
  expect(result.entries.find((e) => e.id === invalid.id)).toMatchObject({
    unresolvedReplacement: true,
    sourceReference: null,
  });
}, 90000);

it("finishes a tied timestamp before stopping on the sixteenth match", () => {
  const project = initializeProject(f.project, f.data);
  const store = openStorage(f.data);
  const key = (position: number) =>
    `20000000-0000-4000-8000-${String(200 - position).padStart(12, "0")}`;
  try {
    store.transaction((tx) => {
      for (let pos = 1; pos <= 129; pos++) {
        // The first older page ends at 128. The next ID at that same
        // millisecond replaces it, even though its text has no query hit.
        const at = new Date(
          Date.UTC(2025, 0, 1) - Math.min(pos, 128),
        ).toISOString();
        const hit = (pos >= 33 && pos <= 47) || pos === 128;
        tx.entries.insert(
          contextEntrySchema.parse({
            id: key(pos),
            projectId: project.id,
            category: "decision",
            scope: "project",
            createdAt: at,
            updatedAt: at,
            schemaVersion: recordVersion,
            content: hit ? `Timeout ${pos}` : `Other ${pos}`,
            sourceReference: pos === 129 ? `supersedes:${key(128)}` : null,
          }),
        );
      }
    });
    const result = reader.retrieve({
      query: "timeout",
      limit: 50,
      maxTokens: 8192,
    });
    expect(result.entries.some((row) => row.id === key(128))).toBe(false);
    expect(
      result.entries.filter((row) => row.content?.startsWith("Timeout")),
    ).toHaveLength(15);
  } finally {
    store.close();
  }
}, 60000);

it("stops cycle detection at a chronologically invalid edge", () => {
  const project = initializeProject(f.project, f.data);
  const store = openStorage(f.data);
  const p = randomUUID(),
    q = randomUUID(),
    n = randomUUID();
  try {
    // Q -> N -> P is valid. A backwards clock leaves P pointing forward
    // to Q, which cannot close a cycle or cancel either valid edge.
    for (const [id, target, day] of [
      [p, q, 1],
      [n, p, 2],
      [q, n, 3],
    ] as const) {
      const at = new Date(Date.UTC(2025, 0, day)).toISOString();
      store.entries.insert(
        contextEntrySchema.parse({
          id,
          projectId: project.id,
          category: "decision",
          scope: "project",
          createdAt: at,
          updatedAt: at,
          schemaVersion: recordVersion,
          content: `Version ${day}`,
          sourceReference: `supersedes:${target}`,
        }),
      );
    }
    expect(reader.retrieve().entries).toMatchObject([{ id: q, replaces: n }]);
  } finally {
    store.close();
  }
}, 60000);

it("uses the project audience for migrated rows in grouping, conflicts and replacements", () => {
  const project = initializeProject(f.project, f.data);
  const store = openStorage(f.data);
  const legacy = randomUUID(),
    duplicate = randomUUID(),
    other = randomUUID();
  const at = "2025-01-01T00:00:00.000Z";
  try {
    const row = {
      projectId: project.id,
      category: "decision",
      content: "Allow retries",
      sourceReference: "retry-policy",
      createdAt: at,
      updatedAt: at,
      schemaVersion: 1,
    };
    for (const fields of [
      { id: legacy, scope: null },
      { id: duplicate, scope: "project" },
      { id: other, scope: "project", content: "Never retry" },
    ])
      store.entries.insert(contextEntrySchema.parse({ ...row, ...fields }));
    const active = reader.retrieve({ explain: true });
    expect(active.entries).toHaveLength(2);
    expect(
      active.entries.every((e) => e.scope === "project" && e.possibleConflict),
    ).toBe(true);
    const identical = active.entries.find((e) => e.content === row.content);
    expect([identical?.id, identical?.also?.[0]?.id].sort()).toEqual(
      [legacy, duplicate].sort(),
    );
    const updated = reader.capture({
      category: "decision",
      scope: "project",
      content: "Retry twice",
      sourceReference: `supersedes:${legacy}`,
    }).entry;
    const result = reader.retrieve();
    expect(result.entries.map((e) => e.id).sort()).toEqual(
      [updated.id, other].sort(),
    );
    expect(result.entries.find((e) => e.id === updated.id)?.replaces).toBe(
      legacy,
    );
    expect(result.entries.every((e) => !e.possibleConflict)).toBe(true);
  } finally {
    store.close();
  }
}, 60000);
