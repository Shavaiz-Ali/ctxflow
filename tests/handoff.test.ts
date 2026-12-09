import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { promisify } from "node:util";
import {
  BranchContext,
  ContextWorkflow,
  initializeProject,
} from "@ctxflow/context-engine";
import { openStorage } from "@ctxflow/storage";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { expect, it } from "vitest";
import { cliPath, fixture, mcpPath } from "./fixture.js";

const exec = promisify(execFile);
type Fixture = ReturnType<typeof fixture>;
const options = (env: Fixture) => ({
  cwd: env.project,
  env: env.env,
  windowsHide: true,
  timeout: 15_000,
});
const git = (env: Fixture, ...args: string[]) =>
  exec("git", args, options(env));
const cli = (env: Fixture, ...args: string[]) =>
  exec(process.execPath, [cliPath, ...args], options(env));
async function connect(env: Fixture, provider: string, session: string) {
  const client = new Client({ name: provider, version: "1.0.0" });
  const transport = new StdioClientTransport({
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
  });
  try {
    await client.connect(transport);
  } catch (error) {
    await transport.close();
    throw error;
  }
  return client;
}
async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
) {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
  const value = result.structuredContent;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`Missing structured content from ${name}.`);
  return value as Record<string, unknown>;
}
async function expectToolError(
  client: Client,
  name: string,
  args: Record<string, unknown>,
) {
  const result = await client
    .callTool({ name, arguments: args })
    .catch((error: unknown) => error);
  expect(
    result instanceof Error ||
      (typeof result === "object" &&
        result !== null &&
        "isError" in result &&
        result.isError),
  ).toBe(true);
}
function resultId(
  result: Record<string, unknown> | undefined,
  field: string,
): string {
  const value = result?.[field];
  if (
    typeof value !== "object" ||
    !value ||
    !("id" in value) ||
    typeof value.id !== "string"
  ) {
    throw new Error(`No ${field} ID returned by MCP.`);
  }
  return value.id;
}

it("shares authored context across independent MCP agent clients, then isolates and resumes the previous branch", async () => {
  const env = fixture();
  const clients = new Set<Client>();
  async function client(provider: string, session: string) {
    const connection = await connect(env, provider, session);
    clients.add(connection);
    return connection;
  }
  async function close(connection: Client) {
    await connection.close();
    clients.delete(connection);
  }
  try {
    await git(env, "init", "--quiet", "-b", "main");
    const commit = (message: string) =>
      git(
        env,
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
        message,
      );
    await commit("base");
    const project = initializeProject(env.project, env.data);
    const other = initializeProject(env.base, env.data);
    await git(env, "switch", "--quiet", "-c", "master");
    await commit("master only");

    const store = openStorage(env.data);
    const session = new BranchContext(store, env.data);
    const claudeSession = session.startSession(
      env.project,
      "claude-code",
      "simulated-claude",
    );
    const codexSession = session.startSession(
      env.project,
      "codex",
      "simulated-codex",
    );
    const foreign = session.startSession(env.base, "claude-code");
    store.close();
    const foreignHandoff = new ContextWorkflow(env.base, env.data).handoff();

    const claude = await client("claude-code", claudeSession.id);
    const decision = await call(claude, "ctxflow_capture_context", {
      category: "decision",
      content: "Use Auth.js for OAuth",
      sourceReference: "ADR-001",
    });
    const decisionId = resultId(decision, "entry");
    expect(decision).toMatchObject({
      entry: {
        projectId: project.id,
        sessionId: claudeSession.id,
        branchNameAtEvent: "master",
        capture: { source: "claude-code", verification: "reported" },
      },
    });
    await call(claude, "ctxflow_capture_context", {
      category: "task",
      content: "Implement session refresh",
      taskState: "pending",
    });
    await expectToolError(claude, "ctxflow_capture_context", {
      category: "issue",
      content: "",
    });
    await expectToolError(claude, "ctxflow_capture_context", {
      category: "issue",
      content: "foreign",
      projectId: other.id,
    });
    await expectToolError(claude, "ctxflow_capture_context", {
      category: "issue",
      content: "foreign",
      sessionId: foreign.id,
    });
    const snapshot = await call(claude, "ctxflow_create_snapshot");
    const snapshotId = resultId(snapshot, "snapshot");
    expect(snapshot).toMatchObject({
      snapshot: { details: { branchName: "master" } },
      context: {
        decisions: [{ id: decisionId, sourceReference: "ADR-001" }],
        pendingTasks: [{ content: "Implement session refresh" }],
      },
    });
    const handoffId = resultId(
      await call(claude, "ctxflow_create_handoff", { targetProvider: "codex" }),
      "handoff",
    );
    await close(claude);

    const codex = await client("codex", codexSession.id);
    const inherited = await call(codex, "ctxflow_get_handoff", { handoffId });
    expect(inherited).toMatchObject({
      handoff: {
        id: handoffId,
        details: { sourceProvider: "claude-code", targetProvider: "codex" },
      },
      provenance: { branchMatch: "same", reachability: "reachable" },
      context: {
        decisions: [{ id: decisionId, content: "Use Auth.js for OAuth" }],
        pendingTasks: [{ content: "Implement session refresh" }],
      },
    });
    await call(codex, "ctxflow_capture_context", {
      category: "progress",
      content: "Callback is implemented",
    });
    const branch = (await cli(env, "context", "-b", "master", "--json")).stdout;
    expect(branch).toContain("Use Auth.js for OAuth");
    expect(branch).toContain("Callback is implemented");
    await git(env, "switch", "--quiet", "main");
    const fromMain = await call(codex, "ctxflow_resume_context");
    expect(fromMain).toMatchObject({
      currentBranch: "main",
      context: { decisions: [], progress: [] },
      handoff: null,
    });
    expect(
      await call(codex, "ctxflow_resume_context", { branch: "master" }),
    ).toMatchObject({
      selectedBranch: "master",
      context: { progress: [{ content: "Callback is implemented" }] },
      handoff: {
        provenance: {
          branchMatch: "different",
          reachability: "not_reachable",
          workingTreeVerification: "unverified",
        },
      },
    });
    expect((await cli(env, "resume", "--handoff", handoffId)).stdout).toContain(
      "different branch",
    );
    expect((await git(env, "branch", "--show-current")).stdout.trim()).toBe(
      "main",
    );
    await git(env, "branch", "-D", "master");
    await close(codex);

    const restarted = await client("codex", codexSession.id);
    expect(
      await call(restarted, "ctxflow_get_snapshot", { snapshotId }),
    ).toMatchObject({
      context: {
        decisions: [{ id: decisionId }],
        progress: [],
      },
    });
    expect(
      await call(restarted, "ctxflow_list_handoffs", {
        branch: "master",
        sessionId: claudeSession.id,
      }),
    ).toMatchObject({ handoffs: [{ id: handoffId }] });
    expect(await call(restarted, "ctxflow_get_handoff", { handoffId })).toEqual(
      {
        ...inherited,
        provenance: {
          ...(inherited.provenance as object),
          currentBranch: "main",
          currentCommit: (await git(env, "rev-parse", "HEAD")).stdout.trim(),
          branchMatch: "different",
          reachability: "not_reachable",
        },
      },
    );
    await expectToolError(restarted, "ctxflow_get_handoff", {
      handoffId: foreignHandoff.handoff.id,
    });
    await expectToolError(restarted, "ctxflow_get_handoff", {
      handoffId: randomUUID(),
    });
  } finally {
    for (const connection of clients) await connection.close();
    env.clean();
  }
}, 150_000);

it("captures manually, validates branch overrides, and retains independent snapshots and handoffs", async () => {
  const env = fixture();
  try {
    await git(env, "init", "--quiet", "-b", "main");
    await git(
      env,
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
    await git(env, "branch", "master");
    await cli(env, "init");
    const read = async (...args: string[]) =>
      JSON.parse((await cli(env, ...args, "--json")).stdout);
    expect(await read("snapshot")).toMatchObject({
      snapshot: { contextEntryIds: [] },
      context: { pendingTasks: [] },
    });
    const capture = await read(
      "capture",
      "task",
      "Implement session refresh",
      "--source",
      "manual",
      "--task-state",
      "pending",
      "--branch",
      "master",
    );
    expect(capture).toMatchObject({
      entry: {
        sessionId: null,
        branchNameAtEvent: "master",
        commitShaAtEvent: null,
        capture: {
          source: "manual",
          observedBranch: "main",
          branchOverride: true,
        },
      },
    });
    expect(capture.entry.capture.observedCommit).toBeTruthy();
    const duplicate = await read(
      "capture",
      "task",
      " Implement session refresh ",
      "--source",
      "manual",
      "--task-state",
      "pending",
      "--branch",
      "master",
    );
    expect(duplicate).toMatchObject({
      duplicate: true,
      entry: { id: capture.entry.id },
    });
    await expect(
      cli(env, "capture", "task", "empty", "-b", "unknown"),
    ).rejects.toMatchObject({ code: 1 });
    expect(await read("resume")).toMatchObject({
      selectedBranch: "main",
      handoff: null,
      context: { pendingTasks: [] },
    });
    const one = await read("handoff", "-b", "master", "--to", "codex");
    const two = await read("handoff", "-b", "master", "--to", "claude-code");
    expect(one.handoff.id).not.toBe(two.handoff.id);
    expect(one.snapshot.id).not.toBe(two.snapshot.id);
    expect(one.handoff.sourceSessionId).toBeNull();
    expect(two.snapshot.contextEntryIds).toEqual([capture.entry.id]);
    expect(
      (await read("resume", "--handoff", one.handoff.id)).handoff.handoff
        .details.targetProvider,
    ).toBe("codex");
    expect(
      (await read("resume", "-b", "master")).handoff.handoff.details
        .targetProvider,
    ).toBe("claude-code");

    await read(
      "capture",
      "progress",
      "Provider activity without a session",
      "--source",
      "codex",
    );
    expect(await read("snapshot")).toMatchObject({
      snapshot: { details: { lastActiveAgent: "codex" } },
    });
    const guide = await read("agent", "config", "codex");
    expect(guide).toMatchObject({
      file: ".codex/config.toml",
      contents: expect.stringContaining('"--provider","codex"'),
    });
    expect(() => statSync(`${env.project}/.codex/config.toml`)).toThrow();
  } finally {
    env.clean();
  }
}, 120_000);
