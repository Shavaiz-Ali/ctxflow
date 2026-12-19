import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { databaseFile } from "@ctxflow/storage";
import { cliPath, fixture } from "./fixture.ts";

// Supply the CLI built from the pinned Phase 9 checkout. Both binaries
// run in the same disposable checkout, with no daemon or provider setup.
const input = process.argv[2];
assert.ok(input, "Supply the built Phase 9 CLI path");
const previous = resolve(input);
assert.notEqual(previous, cliPath);
const f = fixture();
const run = (bin: string, ...args: string[]) =>
  execFileSync(process.execPath, [bin, ...args], {
    cwd: f.project,
    env: f.env,
    windowsHide: true,
    encoding: "utf8",
  });

function state() {
  const db = new DatabaseSync(databaseFile(f.data), { readOnly: true });
  try {
    assert.equal(
      db.prepare("PRAGMA integrity_check").get()?.integrity_check,
      "ok",
    );
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    return db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name",
      )
      .all()
      .map(({ name }) => {
        assert.equal(typeof name, "string");
        assert.match(String(name), /^\w+$/);
        return [
          name,
          db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all(),
        ];
      });
  } finally {
    db.close();
  }
}
try {
  run(previous, "init");
  run(
    previous,
    "capture",
    "decision",
    "Use a short cookie lifetime",
    "--scope",
    "project",
  );
  run(previous, "handoff", "--to", "codex", "--json");
  const before = state();
  const historical = run(previous, "context", "--json");
  const ranked = JSON.parse(
    run(cliPath, "context", "--query", "cookie", "--json"),
  );
  assert.equal(ranked.entries[0]?.content, "Use a short cookie lifetime");
  assert.ok(historical.includes(ranked.entries[0].id));
  assert.equal(run(cliPath, "context", "--json"), historical);
  assert.equal(run(previous, "context", "--json"), historical);
  assert.deepEqual(state(), before);
  console.log(
    `Phase 9 compatibility passed across ${before.length} SQLite tables.`,
  );
} finally {
  f.clean();
}
