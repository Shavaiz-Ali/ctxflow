import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { daemonHealth, nativeHealth } from "@ctxflow/daemon";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const prefix = process.argv[2];
if (!prefix)
  throw new Error("Supply the prefix of the isolated npm global installation.");
const destination = resolve(prefix);
const install = realpathSync.native(
  join(
    destination,
    ...(process.platform === "win32" ? [] : ["lib"]),
    "node_modules",
    "@getctxflow",
    "cli",
  ),
);
const shim = join(
  destination,
  ...(process.platform === "win32" ? ["ctxflow.cmd"] : ["bin", "ctxflow"]),
);
if (!existsSync(shim))
  throw new Error("npm did not install the ctxflow command.");
const bin = join(install, "apps", "cli", "dist", "bin.js");
const root = realpathSync.native(tmpdir());
const base = realpathSync.native(
  mkdtempSync(join(root, "ctxflow-packed-test-")),
);
const project = join(base, "disposable project");
const data = join(base, "data");
const env: NodeJS.ProcessEnv = { ...process.env, CTXFLOW_DATA_DIR: data };
delete env.CTXFLOW_DAEMON_BIN;
const marker = "Use the durable packed install marker";
let client: Client | undefined;

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function run(command: string, args: string[], input?: string) {
  const result = spawnSync(command, args, {
    cwd: project,
    env,
    input,
    encoding: "utf8",
    windowsHide: true,
    timeout: 20000,
  });
  check(
    result.status === 0,
    result.stderr || result.error?.message || "Packed process failed.",
  );
  return result.stdout;
}
const cli = (...args: string[]) => run(process.execPath, [bin, ...args]);

try {
  mkdirSync(project);
  const manifest = JSON.parse(
    readFileSync(join(install, "package.json"), "utf8"),
  ) as { name: string; version: string; publishConfig?: { access?: string } };
  check(
    manifest.name === "@getctxflow/cli" &&
      manifest.publishConfig?.access === "public",
    "Installed npm package has the wrong name or publication access.",
  );
  run("git", ["init", "--quiet", "-b", "main"]);
  run("git", [
    "-c",
    "user.name=CtxFlow smoke",
    "-c",
    "user.email=smoke@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "--allow-empty",
    "-m",
    "fixture",
  ]);
  check(
    cli("--version").trim() === manifest.version,
    "Packed CLI version did not match the installed manifest.",
  );
  cli("init");
  check(
    existsSync(join(data, "context.sqlite")),
    "Packed CLI did not create SQLite.",
  );
  cli("doctor");
  const printed = JSON.parse(
    cli("agent", "config", "claude-code", "--json"),
  ) as { contents: string };
  check(
    printed.contents.includes(install.replaceAll("\\", "\\\\")),
    "Generated MCP command did not point to the installed package.",
  );
  check(
    cli("setup", "--all", "--yes", "--capture").includes("Setup complete"),
    "The packaged setup command did not connect both agents.",
  );
  check(
    JSON.parse(cli("doctor", "--report")).ok,
    "Packaged diagnostics did not pass.",
  );
  for (const [provider, file] of [
    ["cursor", ".cursor/mcp.json"],
    ["antigravity", ".agents/mcp_config.json"],
  ] as const) {
    const config = JSON.parse(readFileSync(join(project, file), "utf8"));
    check(
      config.mcpServers.ctxflow.args.includes(provider),
      `Missing ${provider} MCP registration in the installed package.`,
    );
  }

  const mcp = JSON.parse(readFileSync(join(project, ".mcp.json"), "utf8"))
    .mcpServers.ctxflow as {
    command: string;
    args: string[];
    env: Record<string, string>;
  };
  client = new Client({ name: "packed-install-smoke", version: "1" });
  await client.connect(new StdioClientTransport({ ...mcp, stderr: "pipe" }));
  const saved = await client.callTool({
    name: "ctxflow_capture_context",
    arguments: { category: "decision", content: marker, scope: "branch" },
  });
  check(!saved.isError, "Packed MCP could not save context.");
  const tool = await client.callTool({
    name: "ctxflow_retrieve_context",
    arguments: { query: marker, explain: true },
  });
  const ranked = JSON.parse(
    cli("context", "--ranked", "--query", marker, "--explain", "--json"),
  );
  check(
    !tool.isError &&
      JSON.stringify(tool.structuredContent) === JSON.stringify(ranked) &&
      ranked.entries[0]?.content === marker,
    "Packed CLI and MCP retrieval diverged.",
  );
  // T3 Code imports the generated project-scoped transport. Exercise that
  // transport separately from the Claude hook and without a live model.
  const t3 = new Client({ name: "packed-t3-transport", version: "1" });
  try {
    const exported = JSON.parse(cli("agent", "config", "t3code", "--json"));
    const { ctxflow } = JSON.parse(exported.contents).mcpServers;
    check(
      ctxflow.args.includes("t3code"),
      "The packed T3 Code export lost its provider attribution.",
    );
    await t3.connect(new StdioClientTransport({ ...ctxflow, stderr: "pipe" }));
    const result = await t3.callTool({
      name: "ctxflow_list_context",
      arguments: {},
    });
    check(
      !result.isError && JSON.stringify(result).includes(marker),
      "The packed T3 Code transport could not read the Claude MCP record.",
    );
  } finally {
    await t3.close();
  }
  const settings = JSON.parse(
    readFileSync(join(project, ".claude", "settings.local.json"), "utf8"),
  ).hooks as Record<string, { hooks: { command: string; args: string[] }[] }[]>;
  const sessionId = randomUUID();
  function hook(event: string, fields: Record<string, unknown> = {}) {
    const handler = settings[event]?.[0]?.hooks[0];
    check(handler, "Packed agent hook command was missing.");
    return run(
      handler.command,
      handler.args,
      JSON.stringify({
        hook_event_name: event,
        cwd: project,
        session_id: sessionId,
        ...fields,
      }),
    );
  }
  check(
    hook("SessionStart", { source: "startup" }).includes(marker),
    "Packed startup did not restore MCP evidence.",
  );
  hook("PostToolUse", {
    tool_name: "Edit",
    tool_use_id: "packed-edit",
    tool_input: { file_path: "src/example.ts" },
  });
  check(
    cli("records", "--json").includes("src/example.ts"),
    "Packed automatic capture did not persist a tool observation.",
  );
  check(
    cli("integrations", "--json").includes("connected"),
    "Packed integration did not report its managed configuration.",
  );
  // Inspect delivery through the installed CLI before and after cycling the
  // daemon. Session identity and cursor state belong to the durable store.
  const sessionsBefore = JSON.parse(cli("sessions", "--json")) as {
    projectId: string;
    sessions: { sessionId: string; lastAcknowledged: number }[];
  };
  const session = sessionsBefore.sessions[0];
  check(
    session && session.lastAcknowledged > 0,
    "Packed startup did not advance a session cursor.",
  );
  const { sessionId: persistedSessionId, lastAcknowledged } = session;
  await client.close();
  client = undefined;

  // Each runtime starts from the same populated database. Use the actual
  // installed command to stop it so packaging also covers the control path.
  async function cycle(native: boolean, flags: string[], invalid = false) {
    const child = spawn(process.execPath, [bin, "daemon", "start", ...flags], {
      cwd: project,
      env,
      windowsHide: true,
      stdio: "ignore",
    });
    const closed = once(child, "close");
    void closed.catch(() => undefined);
    try {
      const readHealth = native ? nativeHealth : daemonHealth;
      const deadline = Date.now() + 15_000;
      let ready = false;
      while (Date.now() < deadline && child.exitCode === null) {
        const status = await readHealth(data).catch(() => undefined);
        if (status?.schemaVersion) {
          ready = true;
          break;
        }
        await setTimeout(100);
      }
      check(ready, "The installed daemon did not respond.");
      const doctor = spawnSync(process.execPath, [bin, "doctor"], {
        cwd: project,
        env,
        encoding: "utf8",
        timeout: 20000,
        windowsHide: true,
      });
      check(
        doctor.status === (invalid ? 1 : 0),
        "Incorrect human doctor verdict",
      );
      if (invalid) {
        for (const mode of ["--json", "--report"]) {
          const report = spawnSync(process.execPath, [bin, "doctor", mode], {
            cwd: project,
            env,
            encoding: "utf8",
            timeout: 20000,
            windowsHide: true,
          });
          check(
            report.status === 1 &&
              JSON.parse(report.stdout).packagedNative === "invalid" &&
              report.stdout.includes("native_invalid"),
            "Invalid native metadata was not diagnosed",
          );
        }
      }
      check(
        doctor.stdout.includes(
          native ? "Daemon — Rust" : "Daemon — Node compatibility",
        ),
        "Diagnostics did not report the running daemon.",
      );
      const sync = JSON.parse(cli("sync", "status", "--json")) as {
        projectId: string;
        daemon: string;
        runtime: string | null;
      };
      check(
        sync.projectId === sessionsBefore.projectId &&
          sync.daemon === "online" &&
          sync.runtime === (native ? "rust" : "node"),
        "Packed sync status did not identify the active runtime.",
      );
      cli("daemon", "stop", ...flags);
      const [code] = await closed;
      check(code === 0, "The installed daemon failed to stop.");
      check(
        cli("context", "--json").includes(marker),
        "Changing daemon runtimes lost saved evidence.",
      );
      const sessionsAfter = JSON.parse(
        cli("sessions", "--json"),
      ) as typeof sessionsBefore;
      const restored = sessionsAfter.sessions.find(
        (row) => row.sessionId === persistedSessionId,
      );
      check(
        sessionsAfter.projectId === sessionsBefore.projectId &&
          restored?.lastAcknowledged === lastAcknowledged,
        "Changing daemon runtimes altered the project, session or delivery cursor.",
      );
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await closed;
    }
  }

  const nativeArtifact = process.argv.includes("--native");
  await cycle(false, nativeArtifact ? ["--node"] : []);
  if (nativeArtifact) {
    const filename =
      process.platform === "win32" ? "ctxflow-daemon.exe" : "ctxflow-daemon";
    check(
      existsSync(
        join(
          install,
          "native",
          `${process.platform}-${process.arch}`,
          filename,
        ),
      ),
      "The installed native binary is missing.",
    );
    await cycle(true, []);
    const manifest = join(
      install,
      "native",
      `${process.platform}-${process.arch}`,
      "build.json",
    );
    const original = readFileSync(manifest, "utf8");
    try {
      const altered = { ...JSON.parse(original), sha256: "0".repeat(64) };
      writeFileSync(manifest, JSON.stringify(altered));
      const rejected = spawnSync(process.execPath, [bin, "daemon", "start"], {
        cwd: project,
        env,
        encoding: "utf8",
        windowsHide: true,
        timeout: 10000,
      });
      check(
        rejected.status === 1 &&
          rejected.stderr.includes("checksum validation"),
        "The CLI did not reject a mismatched native digest.",
      );
      // A corrupted native package must fail closed. Explicit rollback still
      // opens the same database with the Node daemon.
      await cycle(false, ["--node"], true);
    } finally {
      writeFileSync(manifest, original);
    }
  }
  cli("disconnect", "--all", "--yes");
  check(
    !existsSync(join(project, ".cursor/mcp.json")) &&
      !existsSync(join(project, ".agents/mcp_config.json")),
    "Disconnect kept a newly managed provider configuration.",
  );
  check(
    cli("context", "--json").includes(marker),
    "Disconnect removed saved evidence.",
  );
  console.log(
    "Packed CLI, MCP, hook capture, restoration, and disconnect passed.",
  );
} finally {
  await client?.close();
  if (dirname(base) === root)
    rmSync(base, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
}
