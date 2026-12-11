import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
import type { AgentProvider } from "./domain.js";
import type { HookAdapter } from "./lifecycle.js";
import { statIfPresent } from "./paths.js";

export type AdapterConfiguration =
  | "configured"
  | "missing"
  | "invalid"
  | "unsupported";
export interface AdapterStatus {
  provider: AgentProvider;
  installed: boolean;
  detected: boolean;
  version: string | null;
  configuration: AdapterConfiguration;
  connected: boolean;
}
export interface McpLaunch {
  command: string;
  args: readonly string[];
  env: { CTXFLOW_DATA_DIR: string };
}
export interface AgentAdapter {
  provider: AgentProvider;
  hook: HookAdapter;
  mcpEntry(contents: string): unknown;
  mcpConfiguration(launch: McpLaunch): { file: string; contents: string };
  inspect(projectRoot: string, options?: { version?: boolean }): AdapterStatus;
}

function within(root: string, target: string): boolean {
  const path = relative(root, target);
  return (
    path === "" ||
    (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`))
  );
}

export function inspectAgent(
  provider: AgentProvider,
  projectRoot: string,
  configuration: AdapterConfiguration,
  checkVersion: boolean,
  executableName = provider.id === "claude-code" ? "claude" : provider.id,
  installationDirectories: readonly string[] = [],
): AdapterStatus {
  const extensions =
    process.platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];
  for (const directory of [
    ...(process.env.PATH ?? "").split(delimiter),
    ...installationDirectories,
  ]) {
    if (!isAbsolute(directory)) continue;
    for (const extension of extensions) {
      const candidate = join(directory, executableName + extension);
      try {
        const executable = realpathSync.native(candidate);
        if (!statSync(executable).isFile()) continue;
        accessSync(executable, constants.X_OK);
        // A project-supplied executable or a Windows shell shim may contain
        // arbitrary code. Detect it without invoking it.
        let version = null;
        if (
          checkVersion &&
          (extension === "" || extension === ".exe") &&
          !within(projectRoot, candidate) &&
          !within(projectRoot, executable)
        ) {
          const result = spawnSync(executable, ["--version"], {
            cwd: dirname(executable),
            encoding: "utf8",
            timeout: 1500,
            maxBuffer: 8192,
            windowsHide: true,
          });
          if (result.status === 0)
            version =
              result.stdout.match(/\b\d+\.\d+\.\d+(?:-[\w.-]+)?\b/)?.[0] ??
              null;
        }
        return {
          provider,
          installed: true,
          detected: true,
          version,
          configuration,
          connected: false,
        };
      } catch {
        // Ignore unavailable PATH entries.
      }
    }
  }
  return {
    provider,
    installed: false,
    detected: false,
    version: null,
    configuration,
    connected: false,
  };
}

export function readProjectConfiguration(
  root: string,
  parts: readonly string[],
  inspect: (content: string) => AdapterConfiguration,
): AdapterConfiguration {
  try {
    const canonicalRoot = realpathSync.native(root);
    let path = canonicalRoot;
    for (const [index, part] of parts.entries()) {
      path = join(path, part);
      const stats = statIfPresent(path);
      if (!stats) return "missing";
      if (index < parts.length - 1) {
        if (!stats.isDirectory()) return "invalid";
      } else if (!stats.isFile() || stats.size > 256 * 1024) {
        return "invalid";
      }
    }
    // Refuse symlinked files and parents so agent detection stays project-local.
    if (!within(canonicalRoot, realpathSync.native(path))) return "invalid";
    return inspect(readFileSync(path, "utf8"));
  } catch {
    return "invalid";
  }
}

export function serverConfiguration(value: unknown): AdapterConfiguration {
  if (value === undefined) return "missing";
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return "invalid";
  const command = Object.hasOwn(value, "command")
    ? Reflect.get(value, "command")
    : undefined;
  if (typeof command !== "string" || command.trim() === "") return "invalid";
  if (
    Object.hasOwn(value, "enabled") &&
    Reflect.get(value, "enabled") === false
  )
    return "missing";
  const args = Object.hasOwn(value, "args")
    ? Reflect.get(value, "args")
    : undefined;
  if (
    args !== undefined &&
    (!Array.isArray(args) || args.some((arg) => typeof arg !== "string"))
  )
    return "invalid";
  if (Object.hasOwn(value, "url")) return "invalid";
  return "configured";
}
