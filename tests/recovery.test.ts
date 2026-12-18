import { execFile, execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import {
  initializeProject,
  projectStatus,
  resolveProject,
} from "@ctxflow/context-engine";
import { openStorage, storageCause } from "@ctxflow/storage";
import { expect, it } from "vitest";
import { backup, validateBackup } from "../packages/storage/backup.ts";
import { cliPath, fixture } from "./fixture.js";

function checkDoctor(
  f: ReturnType<typeof fixture>,
  issue: string,
  registered: boolean,
) {
  for (const mode of [[], ["--json"], ["--report"]]) {
    const result = spawnSync(process.execPath, [cliPath, "doctor", ...mode], {
      cwd: f.project,
      env: f.env,
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    });
    expect(result.status, result.stderr).toBe(1);
    expect(result.stdout).toContain(issue);
    if (mode.length) {
      const report = JSON.parse(result.stdout);
      expect(report).toMatchObject({
        formatVersion: 1,
        ok: false,
        project: { registered },
      });
      expect(report.issues).toContainEqual(
        expect.objectContaining({ code: issue }),
      );
      expect(result.stdout + result.stderr).not.toContain(basename(f.base));
      if (issue === "directory_unavailable")
        expect(report.dataDirectory).toBe("unavailable");
      else expect(report.database.cause).toBe(issue);
    } else {
      expect(result.stdout).toContain(
        registered
          ? "[OK] Project registration"
          : "[FAIL] Project registration",
      );
      if (issue === "directory_unavailable")
        expect(result.stdout).toContain("[FAIL] Data directory permissions");
    }
  }
}

it.runIf(process.platform === "win32")(
  "checks actual child creation against the Windows data directory ACL",
  () => {
    const f = fixture();
    try {
      initializeProject(f.project, f.data);
      const sid = execFileSync("whoami.exe", ["/user", "/fo", "csv", "/nh"], {
        encoding: "utf8",
        windowsHide: true,
      }).match(/S-1-[0-9-]+/)?.[0];
      if (!sid) throw new Error("Fixture SID unavailable");
      const acl = (...args: string[]) =>
        execFileSync("icacls.exe", [f.data, ...args], { windowsHide: true });
      // Deny AddSubdirectory on this disposable directory only. Keep reads,
      // SQLite sidecar access and the ability to restore the ACL intact.
      try {
        acl("/deny", "*" + sid + ":(AD)");
        accessSync(f.data, constants.W_OK);
        expect(() => mkdirSync(join(f.data, "denied"))).toThrow();
        checkDoctor(f, "directory_unavailable", true);
      } finally {
        acl("/remove:d", "*" + sid);
      }
      const healthy = spawnSync(
        process.execPath,
        [cliPath, "doctor", "--report"],
        {
          cwd: f.project,
          env: f.env,
          encoding: "utf8",
          windowsHide: true,
          timeout: 15000,
        },
      );
      expect(healthy.status, healthy.stderr).toBe(0);
      expect(JSON.parse(healthy.stdout).dataDirectory).toBe("accessible");
      expect(
        readdirSync(f.data).filter((name) =>
          name.startsWith(".ctxflow-doctor-"),
        ),
      ).toEqual([]);
    } finally {
      f.clean();
    }
  },
  65000,
);

it("keeps registration visible while a readable database is write protected", () => {
  const f = fixture();
  const file = join(f.data, "context.sqlite");
  try {
    initializeProject(f.project, f.data);
    const project = resolveProject(f.project, f.data);
    chmodSync(file, 0o400);
    try {
      expect(projectStatus(project, f.data)).toMatchObject({
        registered: true,
        database: { state: "unavailable", cause: "access_denied" },
      });
      checkDoctor(f, "access_denied", true);
    } finally {
      chmodSync(file, 0o600);
    }
  } finally {
    f.clean();
  }
}, 50000);

it.runIf(process.platform !== "win32")(
  "classifies unsafe Unix database permissions by code",
  () => {
    const f = fixture();
    try {
      initializeProject(f.project, f.data);
      chmodSync(join(f.data, "context.sqlite"), 0o644);
      expect(() => openStorage(f.data, "read")).toThrow(
        expect.objectContaining({ code: "EACCES" }),
      );
      checkDoctor(f, "access_denied", false);
    } finally {
      f.clean();
    }
  },
  50000,
);

it.each(["-wal", "-shm", "-journal"])(
  "rejects an unsafe %s before either backup operation opens the source",
  async (suffix) => {
    const f = fixture();
    try {
      openStorage(f.data).close();
      const file = join(f.data, "context.sqlite");
      const sidecar = file + suffix;
      const out = join(f.base, "copy");
      const before = readFileSync(file);
      mkdirSync(sidecar);
      expect(() => validateBackup(f.data)).toThrow(
        /regular CtxFlow database file/,
      );
      await expect(backup(f.data, out)).rejects.toThrow(
        /regular CtxFlow database file/,
      );
      rmdirSync(sidecar);
      if (process.platform !== "win32") {
        writeFileSync(sidecar, "private-marker");
        chmodSync(sidecar, 0o644);
        expect(() => validateBackup(f.data)).toThrow(
          expect.objectContaining({ code: "EACCES" }),
        );
        await expect(backup(f.data, out)).rejects.toMatchObject({
          code: "EACCES",
        });
        expect(readFileSync(sidecar, "utf8")).toBe("private-marker");
      }
      expect(existsSync(out)).toBe(false);
      expect(readFileSync(file)).toEqual(before);
    } finally {
      f.clean();
    }
  },
);

it("distinguishes missing, migration, future, busy, read-only and corrupt without repair", () => {
  const f = fixture();
  const file = join(f.data, "context.sqlite");
  const cause = () =>
    projectStatus(resolveProject(f.project), f.data).database.cause;
  try {
    expect(cause()).toBe("missing");
    mkdirSync(f.data, { mode: 0o700 });
    const db = new DatabaseSync(file);
    chmodSync(file, 0o600);
    try {
      db.exec(
        "PRAGMA journal_mode=DELETE; CREATE TABLE sentinel(id); INSERT INTO sentinel VALUES(7); PRAGMA user_version=4",
      );
      expect(cause()).toBe("migration_needed");
      db.exec("PRAGMA user_version=999");
      const before = readFileSync(file);
      expect(cause()).toBe("schema_newer");
      expect(() => openStorage(f.data)).toThrow(/newer/);
      expect(db.prepare("PRAGMA journal_mode").get()?.journal_mode).toBe(
        "delete",
      );
      expect(readFileSync(file)).toEqual(before);
      db.exec("BEGIN EXCLUSIVE");
      // POSIX record locks are process-scoped. Two SQLite implementations
      // in the same process can see through one another's exclusive locks.
      const locked = spawnSync(
        process.execPath,
        [cliPath, "doctor", "--report"],
        {
          cwd: f.project,
          env: f.env,
          encoding: "utf8",
          windowsHide: true,
          timeout: 15000,
        },
      );
      expect(locked.status, locked.stderr).toBe(1);
      expect(JSON.parse(locked.stdout).database.cause).toBe("busy");
      db.exec("ROLLBACK");
    } finally {
      db.close();
    }
    chmodSync(file, 0o400);
    expect(cause()).toBe("access_denied");
    chmodSync(file, 0o600);
    writeFileSync(file, "corrupt".repeat(100));
    expect(cause()).toBe("integrity_failure");
    expect(() => openStorage(f.data)).toThrow();
    expect(readFileSync(file, "utf8")).toBe("corrupt".repeat(100));
    expect(
      storageCause(
        Object.assign(new Error("private"), { code: "ERR_DLOPEN_FAILED" }),
      ),
    ).toBe("addon_unavailable");
  } finally {
    f.clean();
  }
}, 20000);

it("diagnoses edited integrations identically in all modes without leaking secrets", () => {
  const f = fixture();
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [cliPath, ...args], {
      cwd: f.project,
      env: f.env,
      encoding: "utf8",
      timeout: 20000,
    });
  try {
    expect(run("setup", "--agent", "claude-code", "--yes").status).toBe(0);
    const file = join(f.project, ".mcp.json");
    writeFileSync(
      file,
      '{"mcpServers":{"ctxflow":{"command":"private-9321"}}}',
    );
    for (const mode of [[], ["--report"], ["--json"]]) {
      const r = run("doctor", ...mode);
      expect(r.status).toBe(1);
      expect(r.stdout).toContain("configuration_changed");
      expect(r.stdout + r.stderr).not.toContain("private-9321");
      if (mode.length) {
        expect(JSON.parse(r.stdout)).toMatchObject({
          ok: false,
          formatVersion: 1,
        });
        expect(r.stdout).not.toContain(JSON.stringify(f.base).slice(1, -1));
      }
    }
  } finally {
    f.clean();
  }
}, 45000);

it("rolls back interrupted migration and serializes concurrent initializers", async () => {
  const f = fixture();
  try {
    mkdirSync(f.data, { mode: 0o700 });
    const file = join(f.data, "context.sqlite");
    let db = new DatabaseSync(file);
    db.exec(
      "CREATE TABLE live_settings(blocker); INSERT INTO live_settings VALUES(7)",
    );
    db.close();
    chmodSync(file, 0o600);
    expect(() => openStorage(f.data)).toThrow();
    db = new DatabaseSync(file);
    try {
      expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(0);
      expect(
        db.prepare("SELECT blocker FROM live_settings").get()?.blocker,
      ).toBe(7);
      expect(
        db
          .prepare("SELECT name FROM sqlite_schema WHERE name='projects'")
          .get(),
      ).toBeUndefined();
      db.exec("DROP TABLE live_settings");
    } finally {
      db.close();
    }
    const exec = promisify(execFile);
    const init = () =>
      exec(process.execPath, [cliPath, "init"], {
        cwd: f.project,
        env: f.env,
        timeout: 18000,
      });
    await Promise.all([init(), init(), init()]);
    validateBackup(f.data);
    const writes = await Promise.all(
      ["first", "second", "third"].map((marker) =>
        exec(process.execPath, [cliPath, "capture", "decision", marker], {
          cwd: f.project,
          env: f.env,
          timeout: 18000,
        }),
      ),
    );
    expect(writes).toHaveLength(3);
    db = new DatabaseSync(file, { readOnly: true });
    try {
      expect(
        db.prepare("SELECT count(*) AS n FROM context_entries").get()?.n,
      ).toBe(3);
    } finally {
      db.close();
    }
  } finally {
    f.clean();
  }
}, 50000);

it("backs up committed WAL data, excludes uncommitted rows and rejects broken copies", async () => {
  const f = fixture();
  try {
    const project = initializeProject(f.project, f.data);
    const file = join(f.data, "context.sqlite");
    const out = join(f.base, "backup");
    const writer = new DatabaseSync(file);
    try {
      writer.exec("PRAGMA wal_autocheckpoint=0");
      writer
        .prepare("INSERT INTO capture_settings VALUES (?,1,1024)")
        .run(project.id);
      writer.exec(
        "BEGIN IMMEDIATE; UPDATE capture_settings SET max_tokens=512",
      );
      await backup(f.data, out);
      writer.exec("ROLLBACK");
      const snapshot = new DatabaseSync(join(out, "context.sqlite"), {
        readOnly: true,
      });
      try {
        expect(
          snapshot.prepare("SELECT max_tokens FROM capture_settings").get()
            ?.max_tokens,
        ).toBe(1024);
      } finally {
        snapshot.close();
      }
      await expect(backup(f.data, out)).rejects.toThrow();
    } finally {
      writer.close();
    }
    const before = readFileSync(file);
    const broken = join(out, "context.sqlite");
    writeFileSync(broken, "invalid".repeat(100));
    expect(() => validateBackup(out)).toThrow();
    expect(readFileSync(broken, "utf8")).toBe("invalid".repeat(100));
    expect(readFileSync(file)).toEqual(before);
  } finally {
    f.clean();
  }
});
