import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { codexAdapter } from "@ctxflow/adapter-codex";
import { startDaemon } from "@ctxflow/daemon";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { expect, it } from "vitest";
import { cliPath, fixture } from "./fixture.js";

it("shares scoped evidence through the installed workspace hooks and independent MCP clients", async () => {
  const env = fixture();
  const clients: Client[] = [];
  let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
  function run(exe: string, args: string[], input?: string, shell = false) {
    const result = spawnSync(exe, args, {
      cwd: env.project,
      env: env.env,
      input,
      shell,
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    });
    expect(result.status, result.stderr || result.error?.message).toBe(0);
    return result.stdout;
  }
  const cli = (...args: string[]) => run(process.execPath, [cliPath, ...args]);
  const json = (file: string) =>
    JSON.parse(readFileSync(join(env.project, file), "utf8"));
  const connect = async (provider: string) => {
    const { contents } = JSON.parse(cli("agent", "config", provider, "--json"));
    const launch =
      provider === "codex"
        ? (codexAdapter.mcpEntry(contents) as ConstructorParameters<
            typeof StdioClientTransport
          >[0])
        : JSON.parse(contents).mcpServers.ctxflow;
    const client = new Client({ name: provider, version: "1.0.0" });
    clients.push(client);
    await client.connect(new StdioClientTransport(launch));
    return client;
  };
  const call = async (
    client: Client,
    name: string,
    args: Record<string, unknown> = {},
  ) => {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    return result.structuredContent ?? result.content;
  };
  try {
    run("git", ["init", "--quiet", "-b", "main"]);
    run("git", [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--allow-empty",
      "-m",
      "base",
    ]);
    mkdirSync(join(env.project, ".agents"));
    const unrelated = {
      lint: { enabled: false, Stop: [{ command: "example" }] },
    };
    writeFileSync(
      join(env.project, ".agents/hooks.json"),
      JSON.stringify(unrelated),
    );
    cli("init");
    expect(cli("connect", "cursor")).toContain("No changes applied");
    expect(existsSync(join(env.project, ".cursor/hooks.json"))).toBe(false);
    cli("setup", "--all", "--yes", "--capture");
    const first = json(".cursor/hooks.json");
    cli("connect", "--all", "--yes");
    expect(json(".cursor/hooks.json")).toEqual(first);
    expect(json(".agents/hooks.json")).toMatchObject(unrelated);
    const report = cli("doctor", "--report");
    expect(report).not.toContain(env.project);
    expect(JSON.parse(report).providers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: "cursor",
          managedHooks: "connected",
          verificationLevel: 1,
          hostConnection: "unverified",
          automaticRefresh: "unavailable",
        }),
        expect.objectContaining({
          provider: "antigravity",
          managedHooks: "connected",
          hostConnection: "unverified",
          automaticRefresh: "preview",
        }),
      ]),
    );

    daemon = await startDaemon(env.data);
    const [claude, cursor, codex, agy, t3] = await Promise.all([
      connect("claude-code"),
      connect("cursor"),
      connect("codex"),
      connect("antigravity"),
      connect("t3code"),
    ]);
    const evidence = [
      {
        from: claude,
        to: cursor,
        provider: "claude-code",
        category: "decision",
        content: "Keep session refresh server-side",
        sourceReference: "ADR-8",
      },
      {
        from: cursor,
        to: codex,
        provider: "cursor",
        category: "task",
        content: "Add a second refresh test",
        taskState: "pending",
      },
      {
        from: codex,
        to: agy,
        provider: "codex",
        category: "constraint",
        content: "Keep context in local SQLite",
      },
      {
        from: agy,
        to: claude,
        provider: "antigravity",
        category: "decision",
        content: "Reuse the project MCP server",
      },
      {
        from: t3,
        to: cursor,
        provider: "t3code",
        category: "decision",
        content: "Keep T3 tool registration project scoped",
      },
    ];
    const marker = "Keep session refresh server-side";
    const cursorHook = first.hooks.sessionStart[0].command;
    const cursorFrame = {
      hook_event_name: "sessionStart",
      conversation_id: "cursor-ide",
      workspace_roots: [env.project],
      prompt: "fixture-hidden-text",
    };
    const agyHook = json(".agents/hooks.json").ctxflow.SessionStart[0].command;
    const agyFrame = {
      hookEventName: "SessionStart",
      conversationId: "agy-cli",
      workspacePaths: [env.project],
      cwd: env.project,
    };
    for (const { from, to, provider, ...entry } of evidence) {
      const saved = await call(from, "ctxflow_capture_context", {
        ...entry,
        scope: "branch",
      });

      expect(saved).toMatchObject({
        entry: {
          branchNameAtEvent: "main",
          capture: { source: provider, verification: "reported" },
        },
      });
      expect(JSON.stringify(await call(to, "ctxflow_list_context"))).toContain(
        entry.content,
      );
    }
    expect(
      JSON.parse(run(cursorHook, [], JSON.stringify(cursorFrame), true))
        .additional_context,
    ).toContain(marker);
    expect(
      JSON.parse(
        run(
          cursorHook,
          [],
          JSON.stringify({ ...cursorFrame, conversation_id: "cursor-cli" }),
          true,
        ),
      ).additional_context,
    ).toContain(marker);
    expect(
      run(
        cursorHook,
        [],
        JSON.stringify({
          ...cursorFrame,
          workspace_roots: [env.project, env.base],
        }),
        true,
      ),
    ).toBe("");
    expect(
      JSON.stringify(
        JSON.parse(run(agyHook, [], JSON.stringify(agyFrame), true))
          .injectSteps,
      ),
    ).toContain(marker);
    const stop = first.hooks.stop[0].command;
    const stopFrame = JSON.stringify({
      ...cursorFrame,
      hook_event_name: "stop",
      generation_id: "cursor-turn-1",
    });
    run(stop, [], stopFrame, true);
    run(stop, [], stopFrame, true);
    const records = cli("records", "--json");
    expect(
      JSON.parse(records).filter(
        (record: { kind: string }) => record.kind === "turn.complete",
      ),
    ).toHaveLength(1);
    expect(records).not.toContain("fixture-hidden-text");

    await daemon.stop();
    daemon = await startDaemon(env.data);
    const constraint = "Keep provider configuration reversible";
    await call(codex, "ctxflow_capture_context", {
      category: "constraint",
      content: constraint,
      scope: "branch",
    });
    const refresh = json(".agents/hooks.json").ctxflow.PreInvocation[0].command;
    expect(
      run(
        refresh,
        [],
        JSON.stringify({ ...agyFrame, hookEventName: "PreInvocation" }),
        true,
      ),
    ).toContain(constraint);
    expect(JSON.stringify(await call(t3, "ctxflow_list_context"))).toContain(
      marker,
    );

    // A still-running MCP process must resolve the new branch on its next call.
    run("git", ["switch", "--quiet", "-c", "isolation"]);
    expect(
      JSON.stringify(await call(t3, "ctxflow_list_context")),
    ).not.toContain(marker);
    cli("disconnect", "cursor", "--yes");
    cli("disconnect", "antigravity", "--yes");
    expect(json(".agents/hooks.json")).toEqual(unrelated);
    expect(existsSync(join(env.project, ".cursor/mcp.json"))).toBe(false);
  } finally {
    await Promise.allSettled(clients.map((client) => client.close()));
    await daemon?.stop();
    env.clean();
  }
}, 120000);

it("preserves read-only and malformed provider files during bulk setup", () => {
  const env = fixture();
  const folder = join(env.project, ".agents");
  const config = join(folder, "mcp_config.json");
  const original = '{"mcpServers":{"custom":{"command":"example"}}}\n';
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [cliPath, ...args], {
      cwd: env.project,
      env: env.env,
      encoding: "utf8",
      windowsHide: true,
    });
  try {
    expect(cli("init").status).toBe(0);
    mkdirSync(folder);
    writeFileSync(config, original);
    chmodSync(config, 0o444);
    const failed = cli("connect", "--all", "--yes");
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("Configuration is read-only");
    expect(readFileSync(config, "utf8")).toBe(original);
    expect(existsSync(join(env.project, ".cursor"))).toBe(false);
    expect(existsSync(join(folder, "hooks.json"))).toBe(false);
    expect(JSON.parse(cli("integrations", "--json").stdout).providers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: "cursor",
          status: "disconnected",
        }),
        expect.objectContaining({
          provider: "antigravity",
          status: "disconnected",
        }),
      ]),
    );

    chmodSync(config, 0o600);
    writeFileSync(config, "{bad JSON");
    expect(cli("connect", "--all", "--yes").stderr).toContain(
      "Invalid MCP configuration",
    );
    expect(readFileSync(config, "utf8")).toBe("{bad JSON");
    expect(existsSync(join(env.project, ".cursor"))).toBe(false);
    writeFileSync(config, original);
    expect(cli("connect", "--all", "--yes").status).toBe(0);
    expect(cli("disconnect", "antigravity", "--yes").status).toBe(0);
    expect(JSON.parse(readFileSync(config, "utf8"))).toEqual(
      JSON.parse(original),
    );
  } finally {
    if (existsSync(config)) chmodSync(config, 0o600);
    env.clean();
  }
}, 45000);
