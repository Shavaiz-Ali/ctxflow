import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// This opt-in probe uses the caller's signed-in Codex CLI and a real model turn.
// Keep random fixture values and the agent transcript out of committed evidence.
const root = mkdtempSync(join(tmpdir(), "ctxflow probe "));
const project = join(root, "test project");
const data = join(root, "db");
const response = join(root, "response.txt");
const cli = fileURLToPath(new URL("../apps/cli/dist/bin.js", import.meta.url));
const server = fileURLToPath(
  new URL("../packages/mcp-server/dist/bin.js", import.meta.url),
);
const codex = process.argv[2] ? resolve(process.argv[2]) : "codex";
const env = { ...process.env, CTXFLOW_DATA_DIR: data };
const decision = `ctxflow-${randomBytes(16).toString("hex")}`;
const alternate = `alternate-${randomBytes(16).toString("hex")}`;

function run(command: string, args: string[], name: string) {
  const result = spawnSync(command, args, {
    cwd: project,
    encoding: "utf8",
    env,
    maxBuffer: 4 * 1024 * 1024,
    timeout: 240_000,
    windowsHide: true,
  });
  if (result.status !== 0)
    throw new Error(
      `${name} failed (${result.error?.code ?? result.status ?? result.signal}).`,
    );
  return result.stdout;
}

function cliRun(...args: string[]) {
  return run(process.execPath, [cli, ...args], `CtxFlow ${args[0]}`);
}

function capture(category: string, content: string, ...options: string[]) {
  cliRun("capture", category, content, ...options, "--json");
}

try {
  mkdirSync(project);
  run("git", ["init", "-q", "-b", "fixture-primary"], "Git init");
  run(
    "git",
    [
      "-c",
      "user.name=CtxFlow Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "--allow-empty",
      "--no-gpg-sign",
      "-qm",
      "Fixture",
    ],
    "Git commit",
  );
  cliRun("setup", "--agent", "codex", "--yes");
  capture(
    "decision",
    `Architecture verification code: ${decision}`,
    "--scope",
    "branch",
  );
  capture(
    "constraint",
    "The fixture may use only synthetic project data.",
    "--scope",
    "project",
  );
  capture("task", "Create an isolated fixture.", "--task-state", "completed");
  capture("task", "Verify the provider response.", "--task-state", "pending");
  capture("issue", "Blocker: a real model test requires a signed-in provider.");
  run("git", ["switch", "-qc", "fixture-alternate"], "Git alternate branch");
  capture(
    "decision",
    `Architecture verification code: ${alternate}`,
    "--scope",
    "branch",
  );
  run("git", ["switch", "-q", "fixture-primary"], "Git primary branch");

  // Use the same launch command as setup via a process-scoped Codex override.
  // The disposable worktree contains no marker or instructions to approve hooks.
  const log = run(
    codex,
    [
      "-c",
      `mcp_servers.ctxflow.command=${JSON.stringify(process.execPath)}`,
      "-c",
      `mcp_servers.ctxflow.args=${JSON.stringify([server, "--project", project, "--provider", "codex"])}`,
      "-c",
      `mcp_servers.ctxflow.env.CTXFLOW_DATA_DIR=${JSON.stringify(data)}`,
      "-c",
      "mcp_servers.ctxflow.required=true",
      "exec",
      "--ephemeral",
      "--sandbox",
      "read-only",
      "--json",
      "--output-last-message",
      response,
      "Use the CtxFlow ctxflow_list_context tool with default arguments to find the architecture verification code for this branch. Use only that tool. Return just the code on one line.",
    ],
    "Codex model turn",
  );
  const events = log.split(/\r?\n/u).filter((line) => line.startsWith("{"));
  const toolCall = events.some((line) => {
    const event = JSON.parse(line);
    const item = event.item;
    return (
      event.type === "item.completed" &&
      item?.type === "mcp_tool_call" &&
      item.server === "ctxflow" &&
      item.tool === "ctxflow_list_context" &&
      item.status === "completed"
    );
  });
  const rawResponse = readFileSync(response, "utf8").trim();
  const markerMatch = rawResponse.replace(/^`([^`]+)`$/u, "$1") === decision;
  const alternateAbsent = !events.some((line) => line.includes(alternate));
  console.log(JSON.stringify({ toolCall, markerMatch, alternateAbsent }));
  if (!toolCall || !markerMatch || !alternateAbsent) process.exitCode = 1;
} finally {
  rmSync(root, { force: true, recursive: true });
}
