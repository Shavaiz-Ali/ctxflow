import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// The workflow upgrades an isolated npm prefix in place. Keep the workspace
// and SQLite data outside that prefix so uninstallation can be checked too.
const [mode, prefix, fixture, version, source = "0.1.0"] =
  process.argv.slice(2);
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

// Compare the complete logical state while all fixture clients are closed.
// This includes hidden redactions, attribution, branch history and cursors.
function records() {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    db.exec("BEGIN");
    assert.equal(
      db.prepare("PRAGMA integrity_check").get()?.integrity_check,
      "ok",
    );
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name",
      )
      .all();
    return JSON.stringify(
      tables.map(({ name }) => {
        assert.equal(typeof name, "string");
        assert.match(String(name), /^\w+$/);
        return [
          name,
          db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all(),
        ];
      }),
    );
  } finally {
    db.close();
  }
}
function retained() {
  const before = JSON.parse(readFileSync(baseline, "utf8"));
  assert.equal(cli("--version").trim(), version);
  const context = cli("context", "--json");
  assert.ok(
    context.includes(decision) &&
      context.includes(task) &&
      context.includes("Shared upgrade evidence"),
  );
  assert.ok(!context.includes("Forgotten upgrade evidence"));
  const restored = json("resume", "--handoff", before.handoff.handoff.id);
  assert.equal(restored.handoff.snapshot.id, before.handoff.snapshot.id);
  assert.ok(!JSON.stringify(restored).includes("Forgotten upgrade evidence"));
  return before;
}
if (mode === "seed") {
  mkdirSync(project, { recursive: true });
  assert.equal(cli("--version").trim(), source);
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
  const second = join(fixture, "second");
  run("git", ["init", "-q", second]);
  const other = spawnSync(process.execPath, [bin, "init"], {
    cwd: second,
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 20000,
  });
  assert.equal(other.status, 0, other.stderr);
  const linked = join(fixture, "linked");
  run("git", ["worktree", "add", "--detach", "-q", linked]);
  const detached = spawnSync(process.execPath, [bin, "init"], {
    cwd: linked,
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 20000,
  });
  assert.equal(detached.status, 0, detached.stderr);
  writeFileSync(
    join(project, ".mcp.json"),
    JSON.stringify({ mcpServers: { own: { command: "untouched" } } }),
  );
  cli("setup", "--agent", "claude-code", "--yes", "--capture");
  run("git", ["switch", "-q", "-c", "archived"]);
  cli("capture", "decision", "Archived evidence", "--scope", "branch");
  run("git", ["switch", "-q", "main"]);
  run("git", ["branch", "-D", "archived"]);
  cli("capture", "decision", "Shared upgrade evidence", "--scope", "project");
  cli("capture", "decision", decision, "--scope", "branch");
  const session = randomUUID();
  const started = performance.now();
  assert.ok(
    hook("SessionStart", session, { source: "startup" }).includes(decision),
  );
  console.log(
    "Baseline",
    source,
    "SessionStart ms",
    Math.round(performance.now() - started),
  );
  cli("capture", "task", task, "--scope", "branch", "--task-state", "pending");
  assert.ok(hook("UserPromptSubmit", session).includes(task));
  cli("capture", "decision", "Forgotten upgrade evidence", "--scope", "branch");
  const forgotten = json("context").entries.find(
    (row: { content: string }) => row.content === "Forgotten upgrade evidence",
  );
  const handoff = json("handoff", "--to", "codex");
  cli("forget", forgotten.id, "--yes");
  // Explicit pull stages an offer without confirming delivery.
  cli("capture", "progress", "Offer pending at upgrade", "--scope", "branch");
  const active = json("sessions").sessions[0].sessionId;
  const offer = json("sync", "pull", "--session", active);
  assert.ok(offer.offerId && offer.text.includes("Offer pending at upgrade"));
  cli("sync", "pause");
  const sessions = json("sessions");
  assert.ok(sessions.sessions[0]?.lastAcknowledged > 0);
  // A dismissed warning can outlive the observations that produced it.
  const db = new DatabaseSync(database);
  try {
    db.prepare("INSERT INTO live_warning_acks VALUES (?, ?, ?)").run(
      sessions.projectId,
      "fixture-warning",
      new Date().toISOString(),
    );
  } finally {
    db.close();
  }
  writeFileSync(join(fixture, "records.json"), records());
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
  const saved = readFileSync(join(fixture, "records.json"), "utf8");
  assert.equal(records(), saved);
  const before = JSON.parse(readFileSync(baseline, "utf8"));
  assert.deepEqual(json("sessions"), before.sessions);
  assert.deepEqual(json("branches"), before.branches);
  assert.deepEqual(json("capture", "status"), before.capture);
  assert.equal(records(), saved);
  retained();
  const ranked = cli("context", "--query", "upgrade", "--json");
  assert.ok(
    ranked.includes(decision) && !ranked.includes("Forgotten upgrade evidence"),
  );
  assert.equal(records(), saved);
  assert.equal(json("integrations").providers[0].status, "connected");
  const retry = json(
    "sync",
    "pull",
    "--session",
    before.sessions.sessions[0].sessionId,
  );
  assert.ok(
    retry.offerId &&
      retry.text.includes("Offer pending at upgrade") &&
      !retry.text.includes("Forgotten upgrade evidence"),
  );
  cli("sync", "resume");
  const refresh = hook("UserPromptSubmit", before.session);
  assert.ok(
    !refresh.includes(task) && !refresh.includes("Forgotten upgrade evidence"),
  );
  assert.ok(!cli("snapshot", "--json").includes("Forgotten upgrade evidence"));
  writeFileSync(join(fixture, "database.sha256"), digest());
} else if (mode === "reinstalled" || mode === "moved") {
  const before = retained();
  assert.equal(
    json("integrations").providers[0].status,
    mode === "moved" ? "changed" : "connected",
  );
  if (mode === "moved") {
    const doctor = spawnSync(process.execPath, [bin, "doctor", "--report"], {
      cwd: project,
      env,
      encoding: "utf8",
      timeout: 20000,
      windowsHide: true,
    });
    assert.equal(doctor.status, 1);
    assert.ok(doctor.stdout.includes("configuration_changed"));
    cli("disconnect", "--all", "--yes");
    cli("connect", "claude-code", "--yes");
    assert.equal(json("integrations").providers[0].status, "connected");
    const started = performance.now();
    assert.ok(
      hook("SessionStart", randomUUID(), { source: "startup" }).includes(
        decision,
      ),
    );
    console.log(
      "Candidate SessionStart ms",
      Math.round(performance.now() - started),
    );
    cli("capture", "disable");
    cli("disconnect", "--all", "--yes");
    assert.equal(
      JSON.parse(readFileSync(join(project, ".mcp.json"), "utf8")).mcpServers
        .own.command,
      "untouched",
    );
  }
  assert.ok(
    json("sessions").sessions.some(
      (s: { sessionId: string }) =>
        s.sessionId === before.sessions.sessions[0].sessionId,
    ),
  );
  records();
  writeFileSync(join(fixture, "database.sha256"), digest());
} else if (mode === "older-reader") {
  // The prior package can still inspect the candidate's schema 5 records.
  // This deliberately does not reconnect old launch paths or promise downgrade.
  assert.equal(cli("--version").trim(), source);
  const before = JSON.parse(readFileSync(baseline, "utf8"));
  assert.equal(json("status").project.id, before.sessions.projectId);
  const context = cli("context", "--json");
  assert.ok(
    context.includes(decision) &&
      context.includes(task) &&
      !context.includes("Forgotten upgrade evidence"),
  );
  records();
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
