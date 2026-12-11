import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { openStorage } from "@ctxflow/storage";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cliPath, fixture } from "./fixture.js";

// These cases run several real Node processes and optional agent version checks.
vi.setConfig({ testTimeout: 30_000 });
const exec = promisify(execFile);
let env: ReturnType<typeof fixture>;
beforeEach(() => {
  env = fixture();
});
afterEach(() => env.clean());

const cli = (...args: string[]) =>
  exec(process.execPath, [cliPath, ...args], { ...options() });
const options = () => ({
  cwd: env.project,
  env: env.env,
  windowsHide: true,
  timeout: 10_000,
});

it("offers help, version, initialization, status and doctor", async () => {
  expect((await cli("--help")).stdout).toMatch(/Usage: ctxflow/);
  const { version } = JSON.parse(
    readFileSync(new URL("../apps/cli/package.json", import.meta.url), "utf8"),
  );
  expect((await cli("--version")).stdout.trim()).toBe(version);
  expect((await cli("status")).stdout).toContain("Database: missing");
  await expect(cli("doctor")).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining("Run ctxflow init"),
  });
  await cli("init");
  await cli("init");
  const status = (await cli("status")).stdout;
  expect(status).toContain("Registered: yes");
  expect(status).toContain("Database: healthy (schema 5)");
  expect(status).toContain("Claude Code");
  expect(status).toContain("managed installation no");
  expect(status).toContain("host connection unverified");
  expect((await cli("doctor")).stdout).toContain("[OK] Local IPC");
  const { projectId } = JSON.parse(
    readFileSync(join(env.project, ".ctxflow", "project.json"), "utf8"),
  ) as { projectId: string };
  const reopened = openStorage(env.data, "read");
  try {
    expect(reopened.projects.get(projectId)?.name).toBe("project");
    expect(reopened.events.list(projectId, 0, 10)).toHaveLength(1);
  } finally {
    reopened.close();
  }
}, 75_000);

it("uses the Git root from a nested directory and preserves invalid configuration", async () => {
  await exec("git", ["init", "--quiet", env.project], options());
  const nested = join(env.project, "src");
  mkdirSync(nested);
  await exec(process.execPath, [cliPath, "init"], {
    ...options(),
    cwd: nested,
  });
  const config = join(env.project, ".ctxflow", "project.json");
  expect((await cli("status")).stdout).toContain(env.project);
  const invalid = '{"version":42}';
  writeFileSync(config, invalid);
  await expect(cli("init")).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringContaining("Review .ctxflow/project.json"),
  });
  await expect(cli("doctor")).rejects.toMatchObject({
    code: 1,
    stdout: expect.stringContaining("[FAIL] Project configuration"),
  });
  expect(readFileSync(config, "utf8")).toBe(invalid);
});

it("explains empty context and supports inspection in a non-Git project", async () => {
  await expect(cli("context")).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringContaining("Run ctxflow init"),
  });
  await cli("init");
  expect((await cli("branches", "--json")).stdout.trim()).toBe("[]");
  expect((await cli("context")).stdout).toContain("shared project context");
});

it("serializes concurrent init attempts into one project registration", async () => {
  // Let every child exit before fixture cleanup, including when one fails.
  for (const attempt of await Promise.allSettled([
    cli("init"),
    cli("init"),
    cli("init"),
  ])) {
    if (attempt.status === "rejected") throw attempt.reason;
  }
  const { projectId } = JSON.parse(
    readFileSync(join(env.project, ".ctxflow", "project.json"), "utf8"),
  ) as { projectId: string };
  const database = openStorage(env.data, "read");
  try {
    expect(database.events.list(projectId, 0, 10)).toHaveLength(1);
  } finally {
    database.close();
  }
});
