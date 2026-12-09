import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { codexAdapter } from "@ctxflow/adapter-codex";
import {
  acceptLifecycle,
  acknowledgeLiveDelivery,
  ContextEngine,
  initializeProject,
  prepareLiveDelivery,
} from "@ctxflow/context-engine";
import { inspectGit } from "@ctxflow/core";
import { liveDaemonStatus, startDaemon, watchContext } from "@ctxflow/daemon";
import { openStorage } from "@ctxflow/storage";

const count = Number(process.argv[2] ?? 8);
if (!Number.isInteger(count) || count < 3 || count > 100)
  throw new Error("Use a sample count from 3 through 100.");
const root = realpathSync.native(tmpdir());
const base = mkdtempSync(join(root, "ctxflow-bench-"));
const workspace = join(base, "repo with spaces");
const directory = join(base, "data");
const cli = fileURLToPath(new URL("../apps/cli/dist/bin.js", import.meta.url));
const env = { ...process.env, CTXFLOW_DATA_DIR: directory };
const results = new Map<string, number[]>();

function sample(name: string, elapsed: number) {
  const values = results.get(name) ?? [];
  values.push(elapsed);
  results.set(name, values);
}
function time<T>(name: string, work: () => T): T {
  const started = performance.now();
  const result = work();
  sample(name, performance.now() - started);
  return result;
}
function run(
  executable: string,
  args: string[],
  input?: string,
  trace = false,
) {
  const result = spawnSync(executable, args, {
    cwd: workspace,
    env: trace ? { ...env, CTXFLOW_HOOK_PROFILE: "1" } : env,
    input,
    encoding: "utf8",
    windowsHide: true,
    timeout: 30_000,
  });
  if (result.status !== 0)
    throw new Error(
      result.stderr || result.error?.message || `Process failed ${executable}`,
    );
  if (trace) {
    for (const line of result.stderr.split(/\r?\n/)) {
      if (!line.startsWith('{"ctxflowHookProfile":1')) continue;
      const record = JSON.parse(line) as {
        milliseconds: Record<string, number>;
        nodeProcessMs: number;
        peakRssKiB: number;
      };
      for (const [stage, ms] of Object.entries(record.milliseconds))
        sample(`cold.${stage}`, ms);
      sample("cold.nodeProcess", record.nodeProcessMs);
      sample("cold.peakRssMiB", record.peakRssKiB / 1024);
    }
  }
  return result.stdout;
}

let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
let store: ReturnType<typeof openStorage> | undefined;
try {
  mkdirSync(workspace);
  run("git", ["init", "--quiet", "-b", "main"]);
  run("git", [
    "-c",
    "user.name=CtxFlow benchmark",
    "-c",
    "user.email=bench@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "--allow-empty",
    "-m",
    "fixture",
  ]);
  const project = initializeProject(workspace, directory);
  run(process.execPath, [cli, "connect", "--all", "--yes"]);
  run(process.execPath, [cli, "capture", "enable"]);
  store = openStorage(directory, "existing");
  const database = store;
  const installation = database.hooks
    .installations(project.id, workspace)
    .find((row) => row.provider === "codex");
  if (!installation) throw new Error("Benchmark integration unavailable.");
  const direct = JSON.parse(
    readFileSync(join(workspace, ".claude", "settings.local.json"), "utf8"),
  ).hooks.SessionStart[0].hooks[0] as {
    command: string;
    args: string[];
  };
  const command = JSON.parse(
    readFileSync(join(workspace, ".codex", "hooks.json"), "utf8"),
  ).hooks.SessionStart[0].hooks[0] as {
    command: string;
    commandWindows: string;
  };
  const [shell, prompt, empty]: [string, string[], string[]] =
    process.platform === "win32"
      ? [
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", command.commandWindows],
          ["-NoProfile", "-NonInteractive", "-Command", "exit 0"],
        ]
      : ["/bin/sh", ["-c", command.command], ["-c", ":"]];
  const checkpointDb = database.transaction;
  let checkpointStart: number | undefined;
  database.transaction = (work) =>
    checkpointDb((tx) =>
      work({
        ...tx,
        git: {
          ...tx.git,
          checkpoint(...args) {
            checkpointStart = performance.now();
            return tx.git.checkpoint(...args);
          },
        },
        hooks: {
          ...tx.hooks,
          linkCheckpoint(...args) {
            tx.hooks.linkCheckpoint(...args);
            if (checkpointStart !== undefined)
              sample("checkpoint", performance.now() - checkpointStart);
          },
        },
      }),
    );
  daemon = await startDaemon(directory);
  const engine = new ContextEngine(database);
  for (let index = 0; index < count; index++) {
    const external = randomUUID();
    time("shellLaunch", () => run(shell, empty));
    time("nodeLaunch", () => run(process.execPath, ["-e", ""]));
    time("nodeWithHookImports", () =>
      run(process.execPath, [
        "--input-type=module",
        "-e",
        `await import(${JSON.stringify(import.meta.resolve("@ctxflow/context-engine"))}); await import(${JSON.stringify(import.meta.resolve("@ctxflow/adapter-codex"))});`,
      ]),
    );
    time("gitCheckout", () => inspectGit(workspace, true));
    time("sqliteOpenAndVersion", () =>
      openStorage(directory, "existing").close(),
    );
    const output = time("hookStartup", () =>
      run(
        shell,
        prompt,
        JSON.stringify({
          cwd: workspace,
          session_id: external,
          hook_event_name: "SessionStart",
        }),
        true,
      ),
    );
    if (!output.includes("CtxFlow saved context"))
      throw new Error("Startup context unavailable.");
    // This measures the installed Claude exec-form hook on the same
    // fixture. The Codex shell-form configuration is left intact.
    const directOutput = time("directHookStartup", () =>
      run(
        direct.command,
        direct.args,
        JSON.stringify({
          cwd: workspace,
          session_id: randomUUID(),
          hook_event_name: "SessionStart",
          source: "startup",
        }),
      ),
    );
    if (!directOutput.includes("CtxFlow saved context"))
      throw new Error("Direct startup context unavailable.");
    const warm = codexAdapter.hook.decode({
      cwd: workspace,
      session_id: randomUUID(),
      hook_event_name: "SessionStart",
    });
    if (!warm) throw new Error("Invalid warm hook fixture.");
    const warmOutput = time("warmServiceStartup", () =>
      acceptLifecycle(
        database,
        "codex",
        installation.id,
        workspace,
        warm,
        (stage, ms) => sample(`warm.${stage}`, ms),
      ),
    );
    if (!warmOutput) throw new Error("Warm startup context unavailable.");
    warmOutput.confirm();
    const sessionId = database.hooks.sessionId(project.id, "codex", external);
    if (!sessionId) throw new Error("Benchmark session unavailable.");
    const at = new Date().toISOString();
    const session = database.live.session(project.id, sessionId, at, at);
    if (!session) throw new Error("Benchmark lease unavailable.");
    const after = database.live.position(project.id);
    const notice = watchContext(directory, {
      projectId: project.id,
      sessionId,
      after,
    });
    // Wait until the transport is listening before timing commit-to-notice.
    for (let attempt = 0; attempt < 20; attempt++) {
      if ((await liveDaemonStatus(directory, project.id))?.subscriptions) break;
      await setTimeout(10);
    }
    const entry = time("eventPersistence", () =>
      engine.ingest({
        projectId: project.id,
        scope: "project",
        category: "decision",
        content: `Synthetic decision ${index}`,
      }),
    );
    const committed = performance.now();
    const arrived = await notice;
    if (!arrived.events.length)
      throw new Error("Benchmark notice unavailable.");
    sample("commitToNotice", performance.now() - committed);
    time("indexedRetrieval", () =>
      database.live.events(session, after, 12, true),
    );
    const offer = time("incrementalDelivery", () =>
      prepareLiveDelivery(database, session, false),
    );
    if (!offer?.offerId || !offer.text.includes(entry.entry.id))
      throw new Error("Benchmark delivery unavailable.");
    const offerId = offer.offerId;
    time("cursorAcknowledgement", () =>
      acknowledgeLiveDelivery(database, project.id, sessionId, offerId),
    );
    const end = codexAdapter.hook.decode({
      cwd: workspace,
      session_id: external,
      hook_event_name: "SessionEnd",
    });
    if (!end) throw new Error("Invalid benchmark end payload.");
    acceptLifecycle(database, "codex", installation.id, workspace, end);
  }
  const summary = Object.fromEntries(
    [...results].map(([name, values]) => {
      const sorted = values.toSorted((a, b) => a - b);
      const percentile = (fraction: number) =>
        Number(
          (sorted[Math.ceil(values.length * fraction) - 1] ?? 0).toFixed(2),
        );
      return [
        name,
        {
          samples: values.length,
          unit: name.endsWith("MiB") ? "MiB" : "ms",
          p50: percentile(0.5),
          p95: percentile(0.95),
        },
      ];
    }),
  );
  console.log(
    JSON.stringify(
      { platform: process.platform, node: process.versions.node, summary },
      null,
      2,
    ),
  );
} finally {
  await daemon?.stop();
  store?.close();
  const disposable = relative(root, realpathSync.native(base));
  if (!disposable.includes(sep) && disposable.startsWith("ctxflow-bench-"))
    rmSync(base, { recursive: true, force: true, maxRetries: 4 });
}
