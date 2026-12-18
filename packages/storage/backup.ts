import { chmodSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensurePrivateDirectory, verifyPrivateMode } from "@ctxflow/core";
import Database from "better-sqlite3";
import { migrate, readVersion, schemaVersion } from "./src/migrations.ts";

function openSnapshot(directory: string) {
  ensurePrivateDirectory(directory);
  const file = join(directory, "context.sqlite");
  const info = lstatSync(file);
  if (!info.isFile()) throw new Error("Expected a regular database file.");
  verifyPrivateMode(info, 0o177);
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    db.exec("PRAGMA trusted_schema=OFF");
    if (readVersion(db) !== schemaVersion)
      throw new Error("Use the matching schema version for backup.");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function validateBackup(directory: string) {
  const db = openSnapshot(directory);
  const expected = new Database(":memory:");
  try {
    // Compare the schema to a disposable pristine database. Never run
    // migrations, initialization or provider code against the snapshot.
    migrate(expected);
    const schema =
      "SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name";
    if (
      JSON.stringify(db.prepare(schema).all()) !==
        JSON.stringify(expected.prepare(schema).all()) ||
      db.pragma("integrity_check", { simple: true }) !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").all().length
    )
      throw new Error("Backup validation failed.");
  } finally {
    db.close();
    expected.close();
  }
}

export async function backup(source: string, destination: string) {
  const db = openSnapshot(source);
  try {
    // An exclusive new directory prevents replacing an earlier snapshot.
    mkdirSync(destination, { mode: 0o700 });
    const output = join(destination, "context.sqlite");
    await db.backup(output);
    chmodSync(output, 0o600);
    validateBackup(destination);
  } finally {
    db.close();
  }
}

if (
  process.argv[1] &&
  realpathSync.native(process.argv[1]) ===
    realpathSync.native(fileURLToPath(import.meta.url))
) {
  const [operation, from, to] = process.argv.slice(2);
  try {
    if (operation === "create" && from && to)
      await backup(resolve(from), resolve(to));
    else if (operation === "verify" && from && !to)
      validateBackup(resolve(from));
    else throw new Error("Invalid arguments");
    console.log("Validated CtxFlow SQLite snapshot.");
  } catch {
    console.error(
      "Backup failed. Check the private source, schema and new destination. Do not use an incomplete snapshot.",
    );
    process.exitCode = 1;
  }
}
