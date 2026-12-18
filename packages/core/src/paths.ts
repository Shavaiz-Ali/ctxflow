import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

export function isFsError(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

export function statIfPresent(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (isFsError(error, "ENOENT")) return undefined;
    throw error;
  }
}

export function dataDirectory(
  env = process.env,
  platform = process.platform,
  home = homedir(),
): string {
  const override = env.CTXFLOW_DATA_DIR;
  if (override !== undefined) {
    if (!isAbsolute(override))
      throw new Error("Set CTXFLOW_DATA_DIR to an absolute path.");
    return resolve(override);
  }
  if (platform === "win32")
    return join(env.LOCALAPPDATA || join(home, "AppData", "Local"), "CtxFlow");
  if (platform === "darwin")
    return join(home, "Library", "Application Support", "CtxFlow");
  const xdg = env.XDG_DATA_HOME;
  return join(
    xdg && isAbsolute(xdg) ? xdg : join(home, ".local", "share"),
    "ctxflow",
  );
}

export function ensurePrivateDirectory(path: string, create = false): void {
  if (create) mkdirSync(path, { recursive: true, mode: 0o700 });
  const info = lstatSync(path);
  if (!info.isDirectory())
    throw new Error("Use a real directory for CtxFlow data and configuration.");
  verifyPrivateMode(info, 0o077);
}

export function verifyPrivateMode(
  info: { uid: number; mode: number },
  forbidden: number,
): void {
  if (process.platform === "win32") return;
  if (info.uid !== process.getuid?.() || (info.mode & forbidden) !== 0) {
    throw Object.assign(
      new Error(
        "Restrict CtxFlow directory and file permissions to your user (0700 and 0600).",
      ),
      { code: "EACCES" },
    );
  }
}

/** Resolve symlinks before walking upward so aliases share one project registration. */
export function locateProject(directory: string): {
  rootPath: string;
  name: string;
} {
  const start = realpathSync.native(resolve(directory));
  if (!lstatSync(start).isDirectory())
    throw new Error("Select a project directory.");
  let configRoot: string | undefined;
  for (let cursor = start; ; cursor = dirname(cursor)) {
    if (
      statIfPresent(join(cursor, ".git"))?.isDirectory() ||
      statIfPresent(join(cursor, ".git"))?.isFile()
    ) {
      return { rootPath: cursor, name: basename(cursor) || cursor };
    }
    if (!configRoot && statIfPresent(join(cursor, ".ctxflow"))?.isDirectory())
      configRoot = cursor;
    if (dirname(cursor) === cursor) break;
  }
  const rootPath = configRoot ?? start;
  return { rootPath, name: basename(rootPath) || rootPath };
}

/** Derive a UUIDv8 from the canonical root. A moved checkout gets a new identity. */
export function projectIdentity(rootPath: string): string {
  const bytes = createHash("sha256").update(rootPath).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

export function supportedNode(version = process.versions.node): boolean {
  const [major, minor] = version.split(".").map(Number);
  return major === 26 || (major === 24 && (minor ?? 0) >= 14);
}
