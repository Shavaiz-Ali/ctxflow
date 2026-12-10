import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { codexAdapter } from "@ctxflow/adapter-codex";
import { hasSensitiveValue } from "@ctxflow/core";
import { openStorage } from "@ctxflow/storage";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { expect, it } from "vitest";
import { cliPath, fixture } from "./fixture.js";

const exec = promisify(execFile);
type Fixture = ReturnType<typeof fixture>;
type Provider = "claude-code" | "codex";
type AgentCommand = { command: string; commandWindows: string; args: string[] };
const options = (env: Fixture, cwd = env.project) => ({
  cwd,
  env: env.env,
  windowsHide: true,
  timeout: 15000,
});
const cli = (env: Fixture, args: string[], cwd = env.project) =>
  exec(process.execPath, [cliPath, ...args], options(env, cwd));
const git = (env: Fixture, ...args: string[]) =>
  exec("git", args, options(env));
const output = async (env: Fixture, ...args: string[]) =>
  JSON.parse((await cli(env, [...args, "--json"])).stdout);
const configPath = (cwd: string, provider: Provider) =>
  provider === "claude-code"
    ? join(cwd, ".claude", "settings.local.json")
    : join(cwd, ".codex", "hooks.json");

async function initGit(env: Fixture) {
  await git(env, "init", "--quiet", "-b", "master");
  await git(
    env,
    "-c",
    "user.name=CtxFlow",
    "-c",
    "user.email=test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "--allow-empty",
    "-m",
    "base",
  );
  await cli(env, ["init"]);
}
function parseHooks(cwd: string, provider: Provider) {
  return JSON.parse(readFileSync(configPath(cwd, provider), "utf8")) as {
    hooks: Record<string, { hooks: AgentCommand[] }[]>;
  };
}
const measurements: { event: string; ms: number; rssKiB: number }[] = [];

async function deliver(
  env: Fixture,
  provider: Provider,
  session: string,
  event: string,
  fields: Record<string, unknown> = {},
  cwd = env.project,
  payloadCwd = cwd,
) {
  const config = parseHooks(cwd, provider).hooks[event]?.at(-1)?.hooks[0];
  if (!config)
    throw new Error(`Missing configured handler for ${provider} ${event}.`);
  const [binary, args] =
    provider === "claude-code"
      ? ([config.command, config.args] as const)
      : process.platform === "win32"
        ? ([
            "powershell.exe",
            [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              config.commandWindows,
            ],
          ] as const)
        : (["/bin/sh", ["-c", config.command]] as const);
  const childOptions = options(env, cwd);
  const hookEnv: NodeJS.ProcessEnv = { ...childOptions.env };
  const measure = process.env.CTXFLOW_MEASURE === "1";
  if (measure) {
    // Observe peak resident memory in the actual Node hook worker. Only the
    // test process gets this instrumentation and no payload data is printed.
    const probe = join(env.base, "measure.mjs");
    if (!existsSync(probe))
      writeFileSync(
        probe,
        'process.once("exit",()=>process.stderr.write("CTXFLOW_RSS "+process.resourceUsage().maxRSS+"\\n"));',
      );
    hookEnv.NODE_OPTIONS = `--import=${pathToFileURL(probe).href}`;
  }
  const started = performance.now();
  const child = spawn(binary, [...args], {
    ...childOptions,
    env: hookEnv,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (value: string) => {
    stdout += value;
  });
  child.stderr.setEncoding("utf8").on("data", (value: string) => {
    stderr += value;
  });
  child.stdin.on("error", () => {});
  child.stdin.end(
    JSON.stringify({
      cwd: payloadCwd,
      session_id: session,
      hook_event_name: event,
      ...fields,
    }),
  );
  const code = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  const rss = /CTXFLOW_RSS (\d+)/.exec(stderr)?.[1];
  if (measure)
    measurements.push({
      event,
      ms: performance.now() - started,
      rssKiB: Number(rss ?? 0),
    });
  expect(code, stderr).toBe(0);
  expect(stderr.replace(/CTXFLOW_RSS \d+\r?\n/g, "")).toBe("");
  return stdout
    ? (
        JSON.parse(stdout) as {
          hookSpecificOutput: { additionalContext: string };
        }
      ).hookSpecificOutput.additionalContext
    : "";
}

it("previews and reversibly installs only CtxFlow-managed configuration", async () => {
  const env = fixture();
  try {
    await cli(env, ["init"]);
    for (const value of [
      "authorization: Bearer example-credential-123",
      "-----BEGIN PRIVATE KEY-----",
      "github_pat_" + "A".repeat(24),
      "AKIA" + "X".repeat(16),
      "client_secret=example-credential",
    ])
      expect(hasSensitiveValue(value)).toBe(true);
    expect(hasSensitiveValue("Use OAuth authorization code flow")).toBe(false);
    const claude = configPath(env.project, "claude-code");
    const codex = configPath(env.project, "codex");
    mkdirSync(join(env.project, ".claude"));
    mkdirSync(join(env.project, ".codex"));
    const existingClaude = {
      permissions: { defaultMode: "default" },
      hooks: {
        SessionStart: [{ hooks: [{ type: "command", command: "true" }] }],
      },
    };
    const existingCodex = {
      description: "My local hooks",
      hooks: { Stop: [{ hooks: [{ type: "command", command: "true" }] }] },
    };
    const ownToml =
      'model = "example"\n\n[mcp_servers.existing]\ncommand = "example"\n';
    const toml = join(env.project, ".codex", "config.toml");
    const mcp = join(env.project, ".mcp.json");
    writeFileSync(claude, JSON.stringify(existingClaude));
    writeFileSync(codex, JSON.stringify(existingCodex));
    writeFileSync(toml, ownToml);
    writeFileSync(
      mcp,
      JSON.stringify({ mcpServers: { own: { command: "example" } } }),
    );
    expect((await cli(env, ["connect", "--all"])).stdout).toContain(
      "No changes applied",
    );
    expect(readFileSync(toml, "utf8")).toBe(ownToml);
    expect(await output(env, "integrations")).toMatchObject({
      enabled: false,
      providers: ["claude-code", "codex", "cursor", "antigravity"].map(
        (provider) => ({ provider, status: "disconnected" }),
      ),
    });

    await cli(env, ["connect", "--all", "--yes"]);
    const installed = [claude, codex, mcp, toml].map((path) =>
      readFileSync(path, "utf8"),
    );
    await cli(env, ["connect", "--all", "--yes"]);
    expect(
      [claude, codex, mcp, toml].map((path) => readFileSync(path, "utf8")),
    ).toEqual(installed);
    expect(await deliver(env, "claude-code", "disabled", "SessionStart")).toBe(
      "",
    );
    expect(await output(env, "records")).toEqual([]);
    await cli(env, ["disconnect", "--all"]);
    expect(readFileSync(toml, "utf8")).not.toBe(ownToml);
    await cli(env, ["disconnect", "--all", "--yes"]);
    expect(JSON.parse(readFileSync(claude, "utf8"))).toEqual(existingClaude);
    expect(JSON.parse(readFileSync(codex, "utf8"))).toEqual(existingCodex);
    expect(JSON.parse(readFileSync(mcp, "utf8"))).toEqual({
      mcpServers: { own: { command: "example" } },
    });
    expect(readFileSync(toml, "utf8")).toBe(ownToml);
    await expect(
      cli(env, ["disconnect", "--all", "--yes"]),
    ).resolves.toBeDefined();
    writeFileSync(
      toml,
      ownToml + '\n[mcp_servers.ctxflow]\ncommand = "custom"\n',
    );
    await expect(cli(env, ["connect", "--all", "--yes"])).rejects.toThrow(
      "already has different settings",
    );
    expect(JSON.parse(readFileSync(claude, "utf8"))).toEqual(existingClaude);
  } finally {
    env.clean();
  }
}, 60_000);

// Windows launches separate host shells, hook workers, Git, and MCP processes.
it("restores safe Claude and Codex evidence bidirectionally across process restarts and Git checkouts", async () => {
  const env = fixture();
  const clients: Client[] = [];
  try {
    await initGit(env);
    await cli(env, ["connect", "--all", "--yes"]);
    await cli(env, ["capture", "enable"]);
    const claudeId = randomUUID();
    expect(
      await deliver(env, "claude-code", claudeId, "SessionStart", {
        source: "startup",
      }),
    ).toContain('"master"');
    await deliver(env, "claude-code", claudeId, "UserPromptSubmit", {
      prompt: "DO-NOT-STORE prompt",
    });
    const rows = await output(env, "records");
    const internalId = rows.find(
      (item: { kind: string }) => item.kind === "session.start",
    ).sessionId as string;
    const settings = JSON.parse(
      readFileSync(join(env.project, ".mcp.json"), "utf8"),
    ).mcpServers.ctxflow;
    const client = new Client({ name: "claude-stdio-test", version: "1.0.0" });
    clients.push(client);
    await client.connect(
      new StdioClientTransport({
        command: settings.command,
        args: settings.args,
        env: settings.env,
        stderr: "pipe",
      }),
    );
    async function capture(arguments_: Record<string, unknown>) {
      const result = await client.callTool({
        name: "ctxflow_capture_context",
        arguments: { sessionId: internalId, scope: "branch", ...arguments_ },
      });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      return result.structuredContent as { entry: { id: string } };
    }
    await capture({
      category: "decision",
      content: "Use OAuth authorization code flow",
      sourceReference: "ADR-001",
    });
    await capture({
      category: "task",
      content: "Implement callback",
      taskState: "pending",
      sourceReference: "T-10",
    });
    await capture({
      category: "task",
      content: "OLD state for ticket 8",
      taskState: "pending",
      sourceReference: "T-8",
    });
    await capture({
      category: "task",
      content: "Ticket 8 is complete",
      taskState: "completed",
      sourceReference: "T-8",
    });
    const removed = await capture({
      category: "decision",
      content: "A fact to forget",
    });
    await capture({
      category: "constraint",
      content: "Keep local storage",
      scope: "project",
    });
    const bad = await client.callTool({
      name: "ctxflow_capture_context",
      arguments: {
        category: "decision",
        content: "api_key=sk-very-secret-thing-321",
        scope: "branch",
        sessionId: internalId,
      },
    });
    expect(bad.isError).toBe(true);
    expect(JSON.stringify(bad.content)).toContain("possible credential");
    expect(JSON.stringify(bad.content)).not.toContain("thing-321");
    await capture({
      category: "decision",
      content: "Claude session only",
      scope: "session",
    });
    const edit = {
      tool_name: "Edit",
      tool_use_id: "native-tool-1",
      tool_input: {
        file_path: join(env.project, "src", "auth.ts"),
        new_string: "DO-NOT-STORE diff",
      },
      tool_response: { stdout: "DO-NOT-STORE stdout" },
    };
    await deliver(env, "claude-code", claudeId, "PostToolUse", edit);
    await deliver(env, "claude-code", claudeId, "PostToolUse", edit);
    await deliver(env, "claude-code", claudeId, "PostToolUse", {
      ...edit,
      tool_use_id: "secret-file",
      tool_input: { file_path: join(env.project, ".env.local") },
    });
    await deliver(env, "claude-code", claudeId, "PostToolUse", {
      ...edit,
      tool_use_id: "secret-path",
      tool_input: { file_path: join(env.project, "api_key=abcdef12345.ts") },
    });
    await deliver(env, "claude-code", claudeId, "Stop", {
      last_assistant_message: "DO-NOT-STORE reply",
    });
    await deliver(env, "claude-code", claudeId, "PreCompact", {
      trigger: "auto",
    });
    await deliver(env, "claude-code", claudeId, "SessionEnd", {
      reason: "exit",
    });
    expect(await output(env, "checkpoints")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: "claude-code",
          sessions: expect.arrayContaining([internalId]),
          worktreeId: expect.any(String),
        }),
      ]),
    );
    const snapshot = await output(env, "snapshot");
    await cli(env, ["forget", removed.entry.id, "--yes"]);
    const detail = await client.callTool({
      name: "ctxflow_get_snapshot",
      arguments: { snapshotId: snapshot.snapshot.id },
    });
    expect(JSON.stringify(detail.structuredContent)).not.toContain(
      "A fact to forget",
    );
    await client.close();
    clients.pop();

    const codexId = randomUUID();
    const startup = await deliver(env, "codex", codexId, "SessionStart", {
      source: "startup",
    });
    for (const phrase of [
      "Use OAuth authorization code flow",
      "Implement callback",
      "Keep local storage",
      "src/auth.ts",
    ])
      expect(startup).toContain(phrase);
    for (const phrase of [
      "DO-NOT-STORE",
      "api_key",
      "A fact to forget",
      "OLD state for ticket 8",
      "Claude session only",
    ])
      expect(startup).not.toContain(phrase);
    const codexMcp = codexAdapter.mcpEntry(
      readFileSync(join(env.project, ".codex", "config.toml"), "utf8"),
    ) as { command: string; args: string[]; env: Record<string, string> };
    const reader = new Client({ name: "codex-stdio-test", version: "1.0.0" });
    clients.push(reader);
    await reader.connect(
      new StdioClientTransport({ ...codexMcp, stderr: "pipe" }),
    );
    const fromMcp = await reader.callTool({
      name: "ctxflow_list_context",
      arguments: { branch: "master", category: "task" },
    });
    expect(fromMcp.isError).not.toBe(true);
    expect(JSON.stringify(fromMcp.structuredContent)).toContain(
      "Implement callback",
    );

    await deliver(env, "codex", codexId, "PostToolUse", {
      tool_name: "Bash",
      tool_use_id: "test-failed",
      tool_input: { command: "pnpm test" },
      tool_response: { exit_code: 1, stderr: "DO-NOT-STORE diagnostic" },
    });
    await deliver(env, "codex", codexId, "Stop", { turn_id: "turn1" });
    // An event with an older reported timestamp may be retained as history
    // without moving an ended session back to the active state.
    await deliver(env, "codex", codexId, "SessionEnd", {});
    await deliver(env, "codex", codexId, "PostToolUse", {
      timestamp: "2020-01-01T00:00:00.000Z",
      tool_name: "Bash",
      tool_use_id: "late",
      tool_input: { command: "git status" },
    });
    const reverse = await deliver(
      env,
      "claude-code",
      claudeId,
      "SessionStart",
      { source: "resume" },
    );
    expect(reverse).toContain("Test run failed");
    const records = await output(env, "records", "--limit", "100");
    expect(
      records.filter(
        (row: { fact?: { operation: string } }) =>
          row.fact?.operation === "edit",
      ),
    ).toHaveLength(1);
    expect(
      records.find(
        (row: { kind: string; provider: string }) =>
          row.kind === "session.end" && row.provider === "codex",
      ),
    ).toMatchObject({ endReason: "reported" });
    expect(JSON.stringify(records)).not.toContain("DO-NOT-STORE");

    await cli(env, ["config", "set", "context.maxTokens", "256"]);
    const bounded = await deliver(
      env,
      "claude-code",
      randomUUID(),
      "SessionStart",
      { source: "startup" },
    );
    expect(Buffer.byteLength(bounded)).toBeLessThanOrEqual(1024);
    expect(bounded).toContain("Keep local storage");
    expect(bounded).toContain("omitted for budget");
    await cli(env, ["config", "set", "context.maxTokens", "2500"]);
    await git(env, "switch", "--quiet", "-c", "main");
    await deliver(env, "codex", codexId, "PostToolUse", {
      tool_name: "apply_patch",
      tool_use_id: "patch-main",
      tool_input: {
        command:
          "*** Begin Patch\n*** Update File: src/main.ts\n+DO-NOT-STORE patch\n*** End Patch",
      },
    });
    const main = await deliver(
      env,
      "claude-code",
      randomUUID(),
      "SessionStart",
      { source: "startup" },
    );
    expect(main).toContain("src/main.ts");
    expect(main).toContain("Keep local storage");
    expect(main).not.toContain("Use OAuth");
    expect(
      JSON.stringify(await output(env, "context", "--branch", "master")),
    ).toContain("Implement callback");
    await cli(env, ["capture", "disable"]);
    expect(await deliver(env, "codex", randomUUID(), "SessionStart")).toBe("");
    if (process.env.CTXFLOW_MEASURE === "1") {
      const store = openStorage(env.data, "existing");
      try {
        const project = records[0].projectId as string;
        const start = performance.now();
        for (let i = 0; i < 100; i++) store.hooks.records(project, 50, 0);
        console.log(
          "PHASE3_MEASURE",
          JSON.stringify({
            hook: measurements,
            recordsQueryMs: (performance.now() - start) / 100,
          }),
        );
      } finally {
        store.close();
      }
    }
  } finally {
    await Promise.all(clients.map((client) => client.close()));
    env.clean();
  }
}, 180_000);

it("keeps concurrent worktrees isolated and detects interrupted sessions", async () => {
  const env = fixture();
  try {
    await initGit(env);
    const linked = join(env.base, "feature worktree");
    const other = join(env.base, "unrelated");
    await git(env, "worktree", "add", "--quiet", "-b", "feature", linked);
    mkdirSync(other);
    await cli(env, ["init"], other);
    await cli(env, ["connect", "claude-code", "--yes"]);
    await cli(env, ["connect", "codex", "--yes"], linked);
    await cli(env, ["capture", "enable"]);
    const claudeId = randomUUID();
    const codexId = randomUUID();
    await Promise.all([
      deliver(env, "claude-code", claudeId, "SessionStart", {
        timestamp: "2020-01-01T00:00:00.000Z",
      }),
      deliver(env, "codex", codexId, "SessionStart", {}, linked),
    ]);
    // A start racing with the old session can recover it immediately;
    // the next start guarantees recovery even if it went first.
    await deliver(env, "codex", randomUUID(), "SessionStart", {}, linked);
    const before = await output(env, "records");
    expect(
      before.find(
        (row: { provider: string }) => row.provider === "claude-code",
      ),
    ).toMatchObject({ endReason: "interrupted" });
    const unrelatedStart = await deliver(
      env,
      "claude-code",
      "outside-project",
      "SessionStart",
      {},
      env.project,
      other,
    );
    expect(unrelatedStart).toBe("");
    const edit = {
      tool_name: "Edit",
      tool_use_id: "source-id",
      tool_input: { file_path: "src/master.ts" },
    };
    await Promise.all([
      deliver(env, "claude-code", claudeId, "PostToolUse", edit),
      deliver(
        env,
        "codex",
        codexId,
        "PostToolUse",
        {
          tool_name: "apply_patch",
          tool_use_id: "source-id",
          tool_input: { command: "*** Update File: src/feature.ts" },
        },
        linked,
      ),
    ]);
    const receipts = (await output(env, "records", "--limit", "100")).filter(
      (row: { kind: string }) => row.kind === "tool.complete",
    );
    expect(receipts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: "claude-code",
          branchName: "master",
          fact: expect.objectContaining({ files: ["src/master.ts"] }),
        }),
        expect.objectContaining({
          provider: "codex",
          branchName: "feature",
          fact: expect.objectContaining({ files: ["src/feature.ts"] }),
        }),
      ]),
    );
    expect(
      new Set(receipts.map((row: { worktreeId: string }) => row.worktreeId))
        .size,
    ).toBe(2);
    expect(
      new Set(receipts.map((row: { projectId: string }) => row.projectId)).size,
    ).toBe(1);
    expect(
      JSON.parse((await cli(env, ["records", "--json"], other)).stdout),
    ).toEqual([]);
    const linkedContext = await deliver(
      env,
      "codex",
      randomUUID(),
      "SessionStart",
      {},
      linked,
    );
    expect(linkedContext).toContain("src/feature.ts");
    expect(linkedContext).not.toContain("src/master.ts");
  } finally {
    env.clean();
  }
}, 90_000);
