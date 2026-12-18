import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  acknowledgeLiveDelivery,
  BranchContext,
  ContextEngine,
  ContextWorkflow,
  initializeProject,
  liveSessionList,
  liveWarnings,
  prepareLiveDelivery,
} from "@ctxflow/context-engine";
import { now } from "@ctxflow/core";
import { liveDaemonStatus, startDaemon, watchContext } from "@ctxflow/daemon";
import { openStorage } from "@ctxflow/storage";
import { createEvent } from "@ctxflow/sync";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { expect, it } from "vitest";
import { cliPath, fixture, mcpPath } from "./fixture.js";

type Fixture = ReturnType<typeof fixture>;
type Provider = "codex" | "claude-code";
const exec = promisify(execFile);
const options = (env: Fixture, cwd = env.project) => ({
  cwd,
  env: env.env,
  windowsHide: true,
  timeout: 20000,
});
const cli = (env: Fixture, args: string[], cwd = env.project) =>
  exec(process.execPath, [cliPath, ...args], options(env, cwd));
const git = (env: Fixture, ...args: string[]) =>
  exec("git", args, options(env));
async function hook(
  env: Fixture,
  provider: Provider,
  session: string,
  event: string,
  fields: Record<string, unknown> = {},
  cwd = env.project,
  failedOutput = false,
) {
  const path =
    provider === "codex"
      ? join(cwd, ".codex", "hooks.json")
      : join(cwd, ".claude", "settings.local.json");
  const config = JSON.parse(readFileSync(path, "utf8")).hooks[event].at(-1)
    .hooks[0] as { command: string; commandWindows: string; args: string[] };
  const [binary, args]: [string, string[]] =
    provider === "claude-code"
      ? [config.command, config.args]
      : process.platform === "win32"
        ? [
            "powershell.exe",
            [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              config.commandWindows,
            ],
          ]
        : ["/bin/sh", ["-c", config.command]];
  const child = spawn(binary, [...args], {
    ...options(env, cwd),
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "",
    stderr = "";
  child.stdout.setEncoding("utf8").on("data", (data: string) => {
    stdout += data;
  });
  child.stderr.setEncoding("utf8").on("data", (data: string) => {
    stderr += data;
  });
  child.stdin.on("error", () => {});
  child.stdin.end(
    JSON.stringify({
      hook_event_name: event,
      session_id: session,
      cwd,
      ...fields,
    }),
  );
  const status = await new Promise((done, fail) => {
    child.once("close", done);
    child.once("error", fail);
  });
  expect(status, stderr).toBe(0);
  if (failedOutput) expect(stderr).toMatch(/could not process an agent hook/);
  else expect(stderr).toBe("");
  if (!stdout) return "";
  const output = JSON.parse(stdout).hookSpecificOutput as {
    hookEventName: string;
    additionalContext: string;
  };
  expect(output.hookEventName).toBe(event);
  return output.additionalContext;
}
async function mcp(env: Fixture, provider: Provider, session: string) {
  const client = new Client({ name: provider, version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [
        mcpPath,
        "--project",
        env.project,
        "--provider",
        provider,
        "--session",
        session,
      ],
      env: { CTXFLOW_DATA_DIR: env.data },
      stderr: "pipe",
    }),
  );
  return client;
}
async function tool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
) {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
  return result.structuredContent as Record<string, unknown>;
}

it("replays scoped IPC notices and refreshes both active agent sessions through installed hooks", async () => {
  const env = fixture();
  const clients: Client[] = [];
  let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
  try {
    await git(env, "init", "-b", "master", "--quiet");
    mkdirSync(join(env.project, "src"));
    const edited = join(env.project, "src", "shared.ts");
    writeFileSync(edited, "export const original = true;\n");
    await git(env, "add", "src/shared.ts");
    await git(
      env,
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "baseline",
    );
    const project = initializeProject(env.project, env.data);
    await cli(env, ["connect", "--all", "--yes"]);
    await cli(env, ["capture", "enable"]);
    const claudeHost = randomUUID(),
      codexHost = randomUUID();
    await hook(env, "claude-code", claudeHost, "SessionStart");
    await hook(env, "codex", codexHost, "SessionStart");
    function inspect<T>(fn: (store: ReturnType<typeof openStorage>) => T) {
      const store = openStorage(env.data, "existing");
      try {
        return fn(store);
      } finally {
        store.close();
      }
    }
    const sessions = inspect((store) => liveSessionList(store, project.id));
    const claude = sessions.find((s) => s.provider === "claude-code");
    const codex = sessions.find((s) => s.provider === "codex");
    if (!claude || !codex)
      throw new Error("Both startup hooks must register a live session.");
    expect(claude.state).toBe("active");
    expect(codex.branch).toBe("master");
    const writer = await mcp(env, "claude-code", claude.sessionId);
    const reader = await mcp(env, "codex", codex.sessionId);
    clients.push(writer, reader);
    daemon = await startDaemon(env.data);
    const subscription = {
      projectId: project.id,
      sessionId: codex.sessionId,
      after: codex.lastAcknowledged,
    };
    const notice = watchContext(env.data, subscription);
    await expect
      .poll(
        async () =>
          (await liveDaemonStatus(env.data, project.id))?.subscriptions,
        { timeout: 3000, interval: 25 },
      )
      .toBe(1);
    await tool(writer, "ctxflow_capture_context", {
      category: "decision",
      scope: "branch",
      content: "Use the stable OAuth callback",
      sourceReference: "ADR-04",
    });
    const first = await notice;
    const page = first.events.length
      ? first
      : await watchContext(env.data, subscription);
    expect(page.events).toEqual([
      expect.objectContaining({ kind: "context.created" }),
    ]);
    expect(JSON.stringify(page)).not.toContain("OAuth");
    expect(inspect((store) => store.live.cursor(codex)?.ack)).toBe(
      codex.lastAcknowledged,
    );
    expect((await watchContext(env.data, subscription)).events).toEqual(
      page.events,
    );

    // Exercise a real offer with a failed host pipe. The next boundary
    // must retry the evidence with the cursor still at its prior position.
    const fail = join(env.base, "pipe.cjs");
    writeFileSync(
      fail,
      'process.stdout.write=(_,cb)=>{cb(new Error("fixture pipe"));return false}',
    );
    const broken = {
      ...env,
      env: {
        ...env.env,
        NODE_OPTIONS: '--require="' + fail.replaceAll("\\", "/") + '"',
      },
    };
    await expect(
      hook(
        broken,
        "codex",
        codexHost,
        "UserPromptSubmit",
        {
          turn_id: "failed",
        },
        env.project,
        true,
      ),
    ).resolves.toBe("");
    const failed = inspect((store) => store.live.cursor(codex));
    expect(failed?.ack).toBe(codex.lastAcknowledged);
    expect(failed?.failures).toBe(1);
    if (!failed?.attemptedAt) throw new Error("Expected a failed offer");
    // Automatic refresh debounces every offer, including failed writes.
    // Wait for the recorded boundary so fast hosts exercise a real retry.
    const remaining = Date.parse(failed.attemptedAt) + 1500 - Date.now();
    if (remaining > 0)
      await new Promise((resolve) => setTimeout(resolve, remaining));
    expect(
      await hook(env, "codex", codexHost, "UserPromptSubmit", {
        turn_id: "first",
        prompt: "ignored prompt",
      }),
    ).toContain("stable OAuth callback");
    expect(inspect((store) => store.live.cursor(codex)?.ack)).toBe(
      page.events[0]?.sequence,
    );
    expect(
      await hook(env, "codex", codexHost, "UserPromptSubmit", {
        turn_id: "second",
      }),
    ).toBe("");

    await cli(env, ["sync", "pause"]);
    await tool(reader, "ctxflow_capture_context", {
      category: "progress",
      scope: "branch",
      content: "Codex finished the verifier",
    });
    expect(await hook(env, "claude-code", claudeHost, "UserPromptSubmit")).toBe(
      "",
    );
    const explicit = await tool(writer, "ctxflow_sync_pull", {});
    expect(explicit.text).toContain("finished the verifier");
    expect(
      (await tool(writer, "ctxflow_sync_ack", { offerId: explicit.offerId }))
        .acknowledged,
    ).toBe(true);
    expect(
      (await tool(writer, "ctxflow_sync_ack", { offerId: explicit.offerId }))
        .acknowledged,
    ).toBe(false);
    await cli(env, ["sync", "resume"]);

    await hook(env, "claude-code", claudeHost, "PostToolUse", {
      tool_name: "Edit",
      tool_use_id: "claude-edit",
      tool_input: { file_path: edited },
    });
    await hook(env, "codex", codexHost, "PostToolUse", {
      tool_name: "apply_patch",
      tool_use_id: "codex-edit",
      tool_input: { command: "*** Update File: src/shared.ts" },
    });
    const warnings = inspect((store) =>
      liveWarnings(store, {
        projectId: project.id,
        branchId: codex.branchId,
        sessionId: null,
      }),
    );
    const warning = warnings.find((event) => event.rule === "overlapping_edit");
    expect(warning).toMatchObject({
      subjects: ["src/shared.ts"],
      sessions: expect.arrayContaining([
        expect.objectContaining({ provider: "codex" }),
        expect.objectContaining({ provider: "claude-code" }),
      ]),
    });
    if (!warning) throw new Error("Missing overlapping edit warning.");
    await cli(env, ["sync", "dismiss", warning.id]);
    expect(
      inspect((store) =>
        liveWarnings(store, {
          projectId: project.id,
          branchId: codex.branchId,
          sessionId: null,
        }),
      ),
    ).toEqual([]);
    expect(
      inspect((store) =>
        liveWarnings(
          store,
          { projectId: project.id, branchId: codex.branchId, sessionId: null },
          true,
        ),
      )[0]?.acknowledgedAt,
    ).toBeTruthy();
    expect(readFileSync(edited, "utf8")).toBe(
      "export const original = true;\n",
    );

    const other = join(env.base, "other");
    mkdirSync(other);
    const foreign = initializeProject(other, env.data);
    await expect(
      watchContext(env.data, { ...subscription, projectId: foreign.id }),
    ).rejects.toThrow(/session/i);
    const linked = join(env.base, "linked worktree");
    await git(env, "worktree", "add", "-b", "main", "--quiet", linked);
    await cli(env, ["connect", "codex", "--yes"], linked);
    const linkedHost = randomUUID();
    expect(
      await hook(env, "codex", linkedHost, "SessionStart", {}, linked),
    ).not.toContain("stable OAuth callback");
    const linkedSession = inspect((store) =>
      liveSessionList(store, project.id).find((s) => s.branch === "main"),
    );
    if (!linkedSession) throw new Error("Missing linked-worktree session.");
    expect(linkedSession.worktreeId).not.toBe(codex.worktreeId);
    await tool(writer, "ctxflow_capture_context", {
      category: "constraint",
      scope: "project",
      content: "Project-wide storage constraint",
    });
    await tool(writer, "ctxflow_capture_context", {
      category: "decision",
      scope: "branch",
      content: "Master-only implementation detail",
    });
    const linkedNotice = await watchContext(env.data, {
      projectId: project.id,
      sessionId: linkedSession.sessionId,
      after: linkedSession.lastAcknowledged,
    });
    expect(linkedNotice.events).toHaveLength(1);
    const linkedUpdate = await hook(
      env,
      "codex",
      linkedHost,
      "UserPromptSubmit",
      { turn_id: "branch-check" },
      linked,
    );
    expect(linkedUpdate).toContain("Project-wide storage constraint");
    expect(linkedUpdate).not.toContain("Master-only implementation detail");

    await daemon.stop();
    daemon = undefined;
    const workflow = new ContextWorkflow(env.project, env.data);
    workflow.capture({
      category: "decision",
      scope: "branch",
      content: "Captured while daemon offline",
    });
    daemon = await startDaemon(env.data);
    const restart = await watchContext(env.data, subscription);
    expect(restart.events[0]?.id).toBe(page.events[0]?.id);
    const next = await hook(env, "codex", codexHost, "UserPromptSubmit", {
      turn_id: "after-restart",
    });
    expect(next).toContain("Captured while daemon offline");
    expect(next).not.toContain("stable OAuth callback");
    const controller = new AbortController();
    const pending = watchContext(
      env.data,
      {
        ...subscription,
        after: inspect((store) => store.live.position(project.id)),
      },
      controller.signal,
    );
    const reject = expect(pending).rejects.toThrow();
    controller.abort();
    await reject;
  } finally {
    await Promise.all(clients.map((client) => client.close()));
    await daemon?.stop();
    env.clean();
  }
}, 180_000);

it("detects the replay horizon, preserves history, and rejects expired subscriptions", async () => {
  const env = fixture();
  let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
  const project = initializeProject(env.project, env.data);
  const store = openStorage(env.data, "existing");
  try {
    const session = new BranchContext(store, env.data).startSession(
      env.project,
      "codex",
    );
    const scope = {
      projectId: project.id,
      branchId: null,
      sessionId: session.id,
    };
    store.live.observe({
      ...scope,
      worktreeId: null,
      head: null,
      seenAt: now(),
      leaseUntil: new Date(Date.now() + 60_000).toISOString(),
    });
    const { entry } = new ContextEngine(store).ingest({
      projectId: project.id,
      scope: "project",
      category: "decision",
      content: "Retained despite cursor age",
    });
    store.transaction((tx) => {
      for (let index = 0; index < 5001; index++)
        tx.events.append(
          createEvent({
            projectId: project.id,
            sessionId: null,
            scope: "project",
            eventType: "context.updated",
            payload: { contextEntryId: entry.id },
          }),
        );
    });
    expect(store.live.floor(project.id)).toBeGreaterThan(0);
    daemon = await startDaemon(env.data);
    expect(
      (
        await watchContext(env.data, {
          projectId: project.id,
          sessionId: session.id,
          after: 0,
        })
      ).gap,
    ).toBe(true);
    expect(store.live.cursor(scope)).toBeUndefined();
    const offer = prepareLiveDelivery(store, scope, false);
    expect(offer).toMatchObject({
      gap: true,
      text: expect.stringContaining("Retained despite cursor age"),
    });
    if (!offer?.offerId)
      throw new Error("A replay gap should produce a confirmable offer.");
    // Simulate a receiver process dying after retrieval and before ACK.
    // The next process owns a fresh offer and can still read the durable gap.
    const reopened = openStorage(env.data, "existing");
    try {
      const retry = prepareLiveDelivery(reopened, scope, false);
      expect(retry?.through).toBe(offer.through);
      expect(retry?.offerId).not.toBe(offer.offerId);
      if (!retry?.offerId) throw new Error("Missing replacement offer.");
      expect(
        acknowledgeLiveDelivery(
          reopened,
          randomUUID(),
          session.id,
          retry.offerId,
        ),
      ).toBe(false);
      expect(
        acknowledgeLiveDelivery(
          reopened,
          project.id,
          session.id,
          offer.offerId,
        ),
      ).toBe(false);
      expect(
        acknowledgeLiveDelivery(
          reopened,
          project.id,
          session.id,
          retry.offerId,
        ),
      ).toBe(true);
    } finally {
      reopened.close();
    }
    expect(prepareLiveDelivery(store, scope, false)).toBeUndefined();
    // Drop the wake path and force multiple pages. ACK may only cross
    // events that were actually offered within this page's budget.
    writeFileSync(join(env.data, "sync.signal"), "unusable");
    store.hooks.setSettings(project.id, { enabled: true, maxTokens: 256 });
    for (let n = 0; n < 6; n++)
      new ContextEngine(store).ingest({
        projectId: project.id,
        scope: "project",
        category: "decision",
        content: "Evidence " + n + " " + "x".repeat(140),
      });
    const seen = new Set<string>();
    for (let n = 0; n < 6; n++) {
      const part = prepareLiveDelivery(store, scope, false);
      if (!part?.offerId) break;
      expect(part.eventIds.length).toBeLessThan(6);
      for (const id of part.eventIds) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
      }
      expect(
        acknowledgeLiveDelivery(store, project.id, session.id, part.offerId),
      ).toBe(true);
    }
    expect(seen.size).toBe(6);
    expect(prepareLiveDelivery(store, scope, false)).toBeUndefined();
    expect(store.entries.get(project.id, entry.id)).toMatchObject({
      id: entry.id,
    });
    store.live.observe({
      ...scope,
      worktreeId: null,
      head: null,
      seenAt: now(),
      leaseUntil: new Date(Date.now() - 1000).toISOString(),
    });
    expect(liveSessionList(store, project.id)[0]?.state).toBe("stale");
    await expect(
      watchContext(env.data, {
        projectId: project.id,
        sessionId: session.id,
        after: 0,
      }),
    ).rejects.toThrow(/session/i);
  } finally {
    await daemon?.stop();
    store.close();
    env.clean();
  }
}, 45_000);
