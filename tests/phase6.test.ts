import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { cliPath, fixture } from "./fixture.js";

it("previews setup, shares only allowlisted diagnostics, and requires confirmation to forget", () => {
  const env = fixture();
  const secretMarker = "private project evidence used by the test";
  const cli = (...args: string[]) => {
    const result = spawnSync(process.execPath, [cliPath, ...args], {
      cwd: env.project,
      env: { ...env.env, PRIVATE_TEST_VALUE: "never-print-this-value" },
      encoding: "utf8",
      windowsHide: true,
      timeout: 20_000,
    });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
  };
  try {
    const mcp = join(env.project, ".mcp.json");
    expect(cli("setup", "--agent", "claude-code")).toContain(
      "No changes applied",
    );
    expect(existsSync(mcp)).toBe(false);
    expect(
      cli("setup", "--agent", "claude-code", "--yes", "--capture"),
    ).toContain("Setup complete");
    const first = readFileSync(mcp, "utf8");
    cli("setup", "--agent", "claude-code", "--yes");
    expect(readFileSync(mcp, "utf8")).toEqual(first);
    cli("capture", "decision", secretMarker);
    const report = cli("doctor", "--report");
    for (const hidden of [
      env.base,
      env.project,
      env.data,
      secretMarker,
      "never-print-this-value",
    ])
      expect(report).not.toContain(hidden);
    expect(JSON.parse(report)).toMatchObject({
      formatVersion: 1,
      capture: true,
      providers: expect.arrayContaining([
        expect.objectContaining({
          provider: "claude-code",
          managedHooks: "connected",
          approval: "review-in-provider",
        }),
      ]),
    });
    const { entries } = JSON.parse(cli("context", "--json")) as {
      entries: { id: string; content: string }[];
    };
    const entry = entries.find((item) => item.content === secretMarker);
    if (!entry) throw new Error("Expected the captured decision.");
    cli("forget", entry.id);
    expect(cli("context", "--json")).toContain(secretMarker);
    cli("forget", entry.id, "--yes");
    expect(cli("context", "--json")).not.toContain(secretMarker);
  } finally {
    env.clean();
  }
}, 100_000);
