import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The workflow upgrades an isolated npm prefix in place. Keep the workspace
// and SQLite data outside that prefix so uninstallation can be checked too.
const [mode, prefix, fixture, version] = process.argv.slice(2);
if (!prefix || !fixture || !version)
  throw new Error("Supply the upgrade fixture and expected version.");
const project = join(fixture, "workspace with spaces");
const directory = join(fixture, "external SQLite data");
const database = join(directory, "context.sqlite");
const baseline = join(fixture, "baseline.json");
const bin = join(
  prefix,
  ...(process.platform === "win32" ? [] : ["lib"]),
  "node_modules",
  "@getctxflow",
  "cli",
  "apps",
  "cli",
  "dist",
  "bin.js",
);
const env: NodeJS.ProcessEnv = { ...process.env, CTXFLOW_DATA_DIR: directory };
delete env.CTXFLOW_DAEMON_BIN;
const decision = "Keep the upgrade fixture in local SQLite";
const task = "Confirm an already acknowledged update is never replayed";

function run(command: string, args: string[], input?: string) {
  const result = spawnSync(command, args, {
    cwd: project,
    env,
    input,
    encoding: "utf8",
    timeout: 20_000,
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  return result.stdout;
}

const cli = (...args: string[]) => run(process.execPath, [bin, ...args]);
const json = (...args: string[]) => JSON.parse(cli(...args, "--json"));
const digest = () =>
  createHash("sha256").update(readFileSync(database)).digest("hex");

function hook(event: string, session: string, fields = {}) {
  const settings = JSON.parse(
    readFileSync(join(project, ".claude/settings.local.json"), "utf8"),
  );
  const { command, args } = settings.hooks[event][0].hooks[0];
  return run(
    command,
    args,
    JSON.stringify({
      cwd: project,
      session_id: session,
      hook_event_name: event,
      ...fields,
    }),
  );
}

if (mode === "seed") {
  mkdirSync(project, { recursive: true });
  assert.equal(cli("--version").trim(), "0.1.0");
  run("git", ["init", "-q", "-b", "main"]);
  run("git", [
    "-c",
    "user.name=CtxFlow Smoke",
    "-c",
    "user.email=smoke@example.invalid",
    "commit",
    "--allow-empty",
    "--no-gpg-sign",
    "-qm",
    "Fixture",
  ]);
  cli("setup", "--agent", "claude-code", "--yes", "--capture");
  cli("capture", "decision", decision, "--scope", "branch");
  const session = randomUUID();
  assert.ok(
    hook("SessionStart", session, { source: "startup" }).includes(decision),
  );
  cli("capture", "task", task, "--scope", "branch", "--task-state", "pending");
  assert.ok(hook("UserPromptSubmit", session).includes(task));
  const handoff = json("handoff", "--to", "codex");
  const sessions = json("sessions");
  assert.ok(sessions.sessions[0]?.lastAcknowledged > 0);
  writeFileSync(
    baseline,
    JSON.stringify({
      handoff,
      sessions,
      session,
      branches: json("branches"),
      capture: json("capture", "status"),
    }),
  );
} else if (mode === "verify") {
  const before = JSON.parse(readFileSync(baseline, "utf8"));
  assert.equal(cli("--version").trim(), version);
  assert.deepEqual(json("sessions"), before.sessions);
  assert.deepEqual(json("branches"), before.branches);
  assert.deepEqual(json("capture", "status"), before.capture);
  const context = cli("context", "--json");
  assert.ok(context.includes(decision) && context.includes(task));
  const restored = json("resume", "--handoff", before.handoff.handoff.id);
  assert.equal(restored.handoff.snapshot.id, before.handoff.snapshot.id);
  assert.ok(!hook("UserPromptSubmit", before.session).includes(task));
  writeFileSync(join(fixture, "database.sha256"), digest());
} else if (mode === "uninstalled") {
  assert.equal(
    digest(),
    readFileSync(join(fixture, "database.sha256"), "utf8"),
  );
} else {
  throw new Error("Use seed, verify, or uninstalled.");
}
console.log(`Packed upgrade ${mode} passed.`);
