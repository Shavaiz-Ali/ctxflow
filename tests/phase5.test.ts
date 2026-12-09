import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fixture } from "./fixture.js";

describe("hook security and diagnostics", () => {
  it("fails open without leaking malformed input and emits only opted-in timing diagnostics", () => {
    const env = fixture();
    try {
      const script = fileURLToPath(
        new URL("../apps/cli/dist/hook.js", import.meta.url),
      );
      const testValue = "synthetic-hook-credential-that-must-stay-private";
      const args = [
        script,
        "codex",
        env.project,
        env.data,
        randomUUID(),
        "SessionStart",
      ];
      const run = (profile: string, input: string) =>
        spawnSync(process.execPath, args, {
          cwd: env.project,
          env: { ...env.env, CTXFLOW_HOOK_PROFILE: profile },
          input,
          encoding: "utf8",
          timeout: 10000,
          windowsHide: true,
        });
      const invalid = run("0", '{"prompt":"' + testValue + '"');
      expect(invalid.status).toBe(0);
      expect(invalid.stdout).toBe("");
      expect(invalid.stderr).toContain("could not process an agent hook");
      expect(invalid.stderr).not.toContain(testValue);
      expect(invalid.stderr).not.toContain("ctxflowHookProfile");
      const wrongEvent = run(
        "1",
        JSON.stringify({
          session_id: randomUUID(),
          hook_event_name: "Stop",
          cwd: env.project,
          prompt: testValue,
        }),
      );
      expect(wrongEvent.status).toBe(0);
      expect(wrongEvent.stdout).toBe("");
      expect(wrongEvent.stderr).not.toContain(testValue);
      expect(JSON.parse(wrongEvent.stderr)).toMatchObject({
        ctxflowHookProfile: 1,
        milliseconds: {
          nodeAndEntryImports: expect.any(Number),
          stdin: expect.any(Number),
        },
        peakRssKiB: expect.any(Number),
      });
    } finally {
      env.clean();
    }
  });
});
