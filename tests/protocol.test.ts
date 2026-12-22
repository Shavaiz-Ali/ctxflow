import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { promisify } from "node:util";
import { ContextEngine, initializeProject } from "@ctxflow/context-engine";
import { contextEntrySchema, recordVersion } from "@ctxflow/core";
import { daemonHealth } from "@ctxflow/daemon";
import { openStorage } from "@ctxflow/storage";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterEach, beforeEach, expect, it } from "vitest";
import { cliPath, fixture, mcpPath } from "./fixture.js";

let env: ReturnType<typeof fixture>;
beforeEach(() => {
  env = fixture();
});
afterEach(() => env.clean());

it("serves MCP tools through a real stdio client and validates project-scoped requests", async () => {
  const project = initializeProject(env.project, env.data);
  const other = initializeProject(env.base, env.data);
  const store = openStorage(env.data);
  const engine = new ContextEngine(store);
  const { entry } = engine.ingest({
    projectId: project.id,
    category: "task",
    content: "Test stdio access",
  });
  engine.ingest({
    projectId: other.id,
    category: "task",
    content: "Private to another project",
  });
  const snapshot = engine.createSnapshot(project.id);
  const otherSnapshot = engine.createSnapshot(other.id);
  store.close();

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [mcpPath, "--project", env.project],
    env: { CTXFLOW_DATA_DIR: env.data },
    stderr: "pipe",
  });
  const client = new Client({
    name: "ctxflow-integration-test",
    version: "1.0.0",
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name).sort()).toEqual([
      "ctxflow_capture_context",
      "ctxflow_create_handoff",
      "ctxflow_create_snapshot",
      "ctxflow_get_handoff",
      "ctxflow_get_project",
      "ctxflow_get_snapshot",
      "ctxflow_list_context",
      "ctxflow_list_handoffs",
      "ctxflow_resume_context",
      "ctxflow_retrieve_context",
      "ctxflow_status",
      "ctxflow_sync_ack",
      "ctxflow_sync_pull",
      "ctxflow_sync_status",
    ]);
    const call = (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args });
    const ranked = await call("ctxflow_retrieve_context", {
      query: "stdio",
      explain: true,
    });
    const local = await promisify(execFile)(
      process.execPath,
      [cliPath, "context", "--query", "stdio", "--explain", "--json"],
      { cwd: env.project, env: env.env },
    );
    expect(ranked.structuredContent).toEqual(JSON.parse(local.stdout));
    expect(ranked.structuredContent).toMatchObject({
      entries: [{ id: entry.id, content: entry.content }],
    });
    const secret = "password=fixture-value-never-print";
    const rejected = await call("ctxflow_retrieve_context", { query: secret });
    expect(rejected.isError).toBe(true);
    expect(JSON.stringify(rejected)).not.toContain(secret);
    expect(await call("ctxflow_status")).toMatchObject({
      structuredContent: { registered: true },
    });
    expect(await call("ctxflow_get_project")).toMatchObject({
      structuredContent: { project: { id: project.id } },
    });
    expect(
      await call("ctxflow_list_context", { category: "task" }),
    ).toMatchObject({ structuredContent: { entries: [entry] } });
    expect(
      await call("ctxflow_get_snapshot", { snapshotId: snapshot.id }),
    ).toMatchObject({ structuredContent: { snapshot } });
    expect(
      await call("ctxflow_get_snapshot", { snapshotId: otherSnapshot.id }),
    ).toMatchObject({ isError: true });
    expect(
      await call("ctxflow_get_snapshot", { snapshotId: randomUUID() }),
    ).toMatchObject({ isError: true });
    // MCP hosts may handle argument errors as JSON-RPC errors or tool errors.
    const invalid = await call("ctxflow_list_context", { limit: -1 }).catch(
      (error: unknown) => error,
    );
    expect(
      invalid instanceof Error ||
        (invalid &&
          typeof invalid === "object" &&
          "isError" in invalid &&
          invalid.isError),
    ).toBe(true);
  } finally {
    await client.close();
  }
}, 20_000);

it("runs one daemon per data directory and releases IPC and the database on shutdown", async () => {
  initializeProject(env.project, env.data);
  const options = { env: env.env, windowsHide: true };
  const child = spawn(process.execPath, [cliPath, "daemon", "start"], {
    ...options,
    stdio: "ignore",
  });
  const exit = once(child, "exit");
  try {
    await expect
      .poll(() => daemonHealth(env.data), { timeout: 8_000 })
      .toMatchObject({
        pid: child.pid,
        schemaVersion: 5,
        eventSequence: 1,
      });
    await expect(
      promisify(execFile)(process.execPath, [cliPath, "daemon", "start"], {
        ...options,
        timeout: 5000,
      }),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("already running"),
    });
    await promisify(execFile)(process.execPath, [cliPath, "daemon", "stop"], {
      ...options,
      timeout: 8000,
    });
    expect(await exit).toEqual([0, null]);
    expect(await daemonHealth(env.data)).toBeUndefined();
    const again = spawn(process.execPath, [cliPath, "daemon", "start"], {
      ...options,
      stdio: "ignore",
    });
    const restartedExit = once(again, "exit");
    try {
      await expect
        .poll(() => daemonHealth(env.data), { timeout: 8_000 })
        .toMatchObject({ pid: again.pid });
      await promisify(execFile)(process.execPath, [cliPath, "daemon", "stop"], {
        ...options,
        timeout: 8000,
      });
      expect(await restartedExit).toEqual([0, null]);
    } finally {
      if (again.exitCode === null) again.kill();
      await restartedExit;
    }
  } finally {
    if (child.exitCode === null) child.kill();
    await exit;
  }
}, 25_000);

it("distinguishes MCP list excerpts from ranked and paginated full statements", async () => {
  const project = initializeProject(env.project, env.data);
  const id = randomUUID();
  const content = "x".repeat(900) + " except during maintenance";
  const sourceReference = "r".repeat(300) + "#tail";
  const at = "2025-01-01T00:00:00.000Z";
  const store = openStorage(env.data);
  try {
    store.entries.insert(
      contextEntrySchema.parse({
        projectId: project.id,
        id,
        scope: "project",
        category: "decision",
        content,
        sourceReference,
        createdAt: at,
        updatedAt: at,
        schemaVersion: recordVersion,
      }),
    );
    // Put the long statement on the second ordinary CLI page.
    new ContextEngine(store).ingest({
      projectId: project.id,
      category: "progress",
      content: "Newer record",
    });
  } finally {
    store.close();
  }
  const client = new Client({ name: "ctxflow-excerpt-test", version: "1.0.0" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [mcpPath, "--project", env.project],
        env: { CTXFLOW_DATA_DIR: env.data },
        stderr: "pipe",
      }),
    );
    const list = await client.callTool({
      name: "ctxflow_list_context",
      arguments: { category: "decision" },
    });
    expect(list.structuredContent).toMatchObject({
      entries: [
        {
          id,
          content: content.slice(0, 900),
          sourceReference: sourceReference.slice(0, 300),
          truncated: true,
        },
      ],
    });
    const ranked = async (maxTokens: number) =>
      (
        await client.callTool({
          name: "ctxflow_retrieve_context",
          arguments: { category: "decision", maxTokens },
        })
      ).structuredContent;
    expect(await ranked(256)).toMatchObject({
      entries: [{ id, abbreviated: true, content: null }],
    });
    expect(await ranked(1024)).toMatchObject({
      entries: [{ id, abbreviated: false, content, sourceReference }],
    });
    const page = await promisify(execFile)(
      process.execPath,
      [cliPath, "context", "--json", "--limit", "1", "--offset", "1"],
      { cwd: env.project, env: env.env },
    );
    expect(JSON.parse(page.stdout).entries).toMatchObject([
      { id, content, sourceReference },
    ]);
  } finally {
    await client.close();
  }
}, 60000);
