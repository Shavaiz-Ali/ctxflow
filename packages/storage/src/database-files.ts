import { statIfPresent, verifyPrivateMode } from "@ctxflow/core";

function verifyDatabaseFile(path: string, required: boolean): void {
  const info = statIfPresent(path);
  if (!info && !required) return;
  if (!info?.isFile())
    throw new Error(
      "Expected a regular CtxFlow database file. Run ctxflow init to create it.",
    );
  verifyPrivateMode(info, 0o177);
}

// SQLite can consult any of these files even when opening a read-only
// snapshot. Check each path without following symlinks before opening it.
export function verifyDatabaseFiles(filename: string): void {
  verifyDatabaseFile(filename, true);
  for (const suffix of ["-wal", "-shm", "-journal"])
    verifyDatabaseFile(filename + suffix, false);
}
