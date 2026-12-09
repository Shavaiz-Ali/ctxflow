import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  BranchContext,
  branchOverview,
  initializeProject,
  inspectBranch,
  resolveProject,
  selectBranch,
} from "@ctxflow/context-engine";
import { projectIdentity } from "@ctxflow/core";
import { databaseFile, openStorage } from "@ctxflow/storage";
import { expect, it } from "vitest";
import { cliPath, fixture } from "./fixture.js";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
}
function repository(directory: string) {
  git(directory, "init", "--quiet", "-b", "main");
  git(
    directory,
    "-c",
    "user.name=CtxFlow Test",
    "-c",
    "user.email=test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "--allow-empty",
    "-m",
    "initial",
  );
}

it("preserves branch and session history across checkout changes, worktrees, and process restarts", () => {
  const env = fixture();
  try {
    repository(env.project);
    git(env.project, "branch", "master");
    const project = initializeProject(env.project, env.data);
    const sibling = join(env.base, "linked");
    git(
      env.project,
      "worktree",
      "add",
      "--quiet",
      "-b",
      "feature/linked",
      sibling,
    );
    expect(initializeProject(sibling, env.data).id).toBe(project.id);
    git(env.project, "switch", "--quiet", "master");
    const independent = join(env.base, "independent");
    mkdirSync(independent);
    repository(independent);
    const other = initializeProject(independent, env.data);
    expect(other.id).not.toBe(project.id);
    const storage = openStorage(env.data);
    try {
      const capture = new BranchContext(storage, env.data);
      const codex = capture.startSession(env.project, "codex", "codex-1");
      const claude = capture.startSession(env.project, "claude-code");
      capture.capture(env.project, {
        scope: "project",
        category: "constraint",
        content: "Shared convention",
      });
      const decision = capture.capture(env.project, {
        sessionId: codex.id,
        category: "decision",
        content: "Master decision",
      });
      capture.capture(env.project, {
        sessionId: claude.id,
        category: "task",
        content: "Master task",
        taskState: "pending",
      });
      capture.capture(sibling, {
        category: "issue",
        content: "Worktree issue",
      });
      capture.capture(independent, {
        category: "issue",
        content: "Separate repository",
      });
      git(env.project, "switch", "--quiet", "main");
      const main = capture.capture(env.project, {
        sessionId: codex.id,
        category: "decision",
        content: "Main decision",
      });
      capture.endSession(env.project, codex.id);
      const location = resolveProject(env.project, env.data);
      const current = selectBranch(location, storage);
      expect(current?.id).toBe(main.entry.branchId);
      const currentContext = inspectBranch(storage, location, current, {
        limit: 30,
        offset: 0,
      });
      expect(currentContext.entries.map(({ content }) => content)).toEqual(
        expect.arrayContaining(["Main decision", "Shared convention"]),
      );
      expect(
        currentContext.entries.some(
          ({ content }) => content === "Master decision",
        ),
      ).toBe(false);
      const master = selectBranch(location, storage, "master");
      expect(master?.id).toBe(decision.entry.branchId);
      expect(claude.startingBranchId).toBe(master?.id);
      expect(codex.startingBranchId).toBe(master?.id);
      const selected = inspectBranch(storage, location, master, {
        sessionId: codex.id,
        limit: 30,
        offset: 0,
      });
      expect(selected.entries.map(({ content }) => content)).toEqual([
        "Master decision",
      ]);
      expect(selected.sessionSpansBranches).toBe(true);
      expect(
        selected.recentActivity.every(
          ({ event }) => event.branchNameAtEvent === "master",
        ),
      ).toBe(true);
      expect(
        branchOverview(storage, location).find(({ name }) => name === "master")
          ?.recordedSessions,
      ).toBe(2);
      expect(storage.git.worktree(location.git?.gitDir ?? "")?.id).not.toBe(
        storage.git.worktree(
          resolveProject(sibling, env.data).git?.gitDir ?? "",
        )?.id,
      );
      expect(
        storage.entries
          .list(other.id, {
            branchId:
              selectBranch(resolveProject(independent, env.data), storage)
                ?.id ?? null,
            limit: 30,
            offset: 0,
          })
          .map(({ content }) => content),
      ).toEqual(["Separate repository"]);
      git(env.project, "switch", "--quiet", "master");
      expect(
        selectBranch(resolveProject(env.project, env.data), storage)?.id,
      ).toBe(master?.id);
      git(env.project, "switch", "--quiet", "main");
    } finally {
      storage.close();
    }
    const cli = (...args: string[]) =>
      execFileSync(process.execPath, [cliPath, ...args], {
        cwd: env.project,
        env: env.env,
        encoding: "utf8",
        windowsHide: true,
        timeout: 12_000,
      });
    const master = JSON.parse(
      cli("context", "-b", "master", "--history", "--json"),
    );
    expect(master.pending[0].content).toBe("Master task");
    expect(master.checkpoint.throughSequence).toBeGreaterThan(0);
    expect(cli("context", "-b", "main")).toContain("Main decision");
    expect(cli("branches")).toContain("feature/linked");
    expect(cli("context", "--all-branches")).toContain("master");
    expect(() => cli("context", "-b", "missing")).toThrow();
    expect(() => cli("context", "-b", "master", "--session", "bad")).toThrow();
    git(env.project, "branch", "-D", "master");
    expect(cli("branches")).toMatch(/master \[archived\]/);
    expect(cli("context", "-b", "master")).toContain("Master task");
    initializeProject(env.project, env.data); // Observe the deletion before reusing the name.
    git(env.project, "switch", "--quiet", "-c", "master");
    initializeProject(env.project, env.data);
    expect(cli("context", "-b", "master")).not.toContain("Master task");
    expect(cli("context", "-b", master.branch.id)).toContain("Master task");
    git(env.project, "switch", "--quiet", "--detach", "HEAD");
    const detached = JSON.parse(cli("context", "--json"));
    expect(detached.branch).toBeNull();
    expect(
      detached.entries.map((entry: { content: string }) => entry.content),
    ).toEqual(["Shared convention"]);
  } finally {
    env.clean();
  }
}, 90_000);

it("upgrades an actual v1 database without rewriting historic IDs, timestamps, or sequence", () => {
  const env = fixture();
  try {
    repository(env.project);
    mkdirSync(env.data, { mode: 0o700 });
    const file = databaseFile(env.data);
    const legacy = new DatabaseSync(file);
    const projectId = projectIdentity(env.project);
    const sessionId = randomUUID();
    const entryId = randomUUID();
    const eventId = randomUUID();
    const time = "2024-01-01T00:00:00.000Z";
    try {
      legacy.exec(
        readFileSync(new URL("./phase1.sql", import.meta.url), "utf8"),
      );
      legacy
        .prepare("INSERT INTO projects VALUES (?,?,?,?,?)")
        .run(projectId, "project", env.project, time, time);
      legacy
        .prepare("INSERT INTO agent_sessions VALUES (?,?,?,?,?,?,?)")
        .run(sessionId, projectId, "codex", "historic", time, null, "active");
      legacy
        .prepare("INSERT INTO context_entries VALUES (?,?,?,?,?,?,?,?,?)")
        .run(
          entryId,
          projectId,
          sessionId,
          "decision",
          "Old decision",
          null,
          time,
          time,
          1,
        );
      legacy
        .prepare("INSERT INTO context_events VALUES (?,?,?,?,?,?,?,?)")
        .run(
          27,
          eventId,
          projectId,
          sessionId,
          "context.created",
          JSON.stringify({ contextEntryId: entryId }),
          time,
          1,
        );
    } finally {
      legacy.close();
    }
    if (process.platform !== "win32") {
      chmodSync(file, 0o600);
    }
    expect(initializeProject(env.project, env.data).id).toBe(projectId);
    const store = openStorage(env.data);
    try {
      expect(store.sessions.get(projectId, sessionId)).toMatchObject({
        startedAt: time,
        startingBranchId: null,
      });
      expect(store.entries.get(projectId, entryId)).toMatchObject({
        createdAt: time,
        branchId: null,
        scope: null,
        schemaVersion: 1,
      });
      expect(store.events.list(projectId, 0, 10)[0]).toMatchObject({
        sequence: 27,
        event: { id: eventId, timestamp: time, branchId: null },
      });
      const entry = new BranchContext(store, env.data).capture(env.project, {
        category: "decision",
        content: "New decision",
      }).entry;
      expect(entry.branchNameAtEvent).toBe("main");
      expect(entry.schemaVersion).toBe(3);
    } finally {
      store.close();
    }
  } finally {
    env.clean();
  }
}, 20_000);
