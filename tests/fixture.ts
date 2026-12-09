import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const cliPath = fileURLToPath(
  new URL("../apps/cli/dist/bin.js", import.meta.url),
);
export const daemonPath = fileURLToPath(
  new URL("../apps/daemon/dist/main.js", import.meta.url),
);
export const mcpPath = fileURLToPath(
  new URL("../packages/mcp-server/dist/bin.js", import.meta.url),
);

export function fixture() {
  const temporaryRoot = realpathSync.native(tmpdir());
  const base = realpathSync.native(mkdtempSync(join(temporaryRoot, "cf-")));
  if (dirname(base) !== temporaryRoot)
    throw new Error("The test directory escaped the temporary root.");
  const project = join(base, "project");
  const data = join(base, "data");
  mkdirSync(project);
  return {
    base,
    project,
    data,
    env: { ...process.env, CTXFLOW_DATA_DIR: data },
    clean: () =>
      rmSync(base, {
        recursive: true,
        force: true,
        // A Git or SQLite handle can linger briefly during Windows cleanup.
        maxRetries: process.platform === "win32" ? 12 : 4,
        retryDelay: 100,
      }),
  };
}
