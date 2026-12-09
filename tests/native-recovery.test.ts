import { type ChildProcess, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  BranchContext,
  ContextWorkflow,
  initializeProject,
} from "@ctxflow/context-engine";
import { now } from "@ctxflow/core";
import {
  nativeBinary,
  nativeHealth,
  nativeRequest,
  watchContext,
} from "@ctxflow/daemon";
import { openStorage } from "@ctxflow/storage";
import { expect, it } from "vitest";
import { fixture } from "./fixture.js";

function nativeAvailable() {
  try {
    nativeBinary();
    return true;
  } catch {
    return false;
  }
}

it.skipIf(!nativeAvailable() && process.env.CTXFLOW_REQUIRE_NATIVE !== "1")(
  "recovers from startup errors, rejected frames, abrupt clients and a stale endpoint",
  async () => {
    const binary = nativeBinary();
    const env = fixture();
    const options = { env: env.env, windowsHide: true };
    const args = ["--data-dir", env.data];
    let child: ChildProcess | undefined;
    let closed: Promise<unknown[]> | undefined;
    let stderr = "";
    async function launch() {
      child = spawn(binary, args, {
        ...options,
        stdio: ["ignore", "ignore", "pipe"],
      });
      child.stderr?.on("data", (chunk) => {
        stderr += String(chunk);
      });
      closed = once(child, "close");
      void closed.catch(() => undefined);
      await expect
        .poll(() => nativeHealth(env.data).catch(() => undefined), {
          timeout: 8000,
        })
        .toMatchObject({ pid: child.pid });
    }
    try {
      mkdirSync(env.data, { mode: 0o700 });
      await expect(
        promisify(execFile)(binary, args, { ...options, timeout: 5000 }),
      ).rejects.toMatchObject({ code: 1 });
      const first = initializeProject(env.project, env.data);
      const other = join(env.base, "other");
      mkdirSync(other);
      const second = initializeProject(other, env.data);
      const store = openStorage(env.data);
      const capture = new BranchContext(store, env.data);
      const firstSession = capture.startSession(env.project, "codex");
      const secondSession = capture.startSession(other, "claude-code");
      for (const session of [firstSession, secondSession]) {
        store.live.observe({
          projectId: session.projectId,
          sessionId: session.id,
          branchId: null,
          worktreeId: session.worktreeId ?? null,
          head: null,
          seenAt: now(),
          leaseUntil: new Date(Date.now() + 60_000).toISOString(),
        });
      }
      const after = store.live.position(first.id);
      store.close();

      if (process.platform !== "win32") {
        chmodSync(env.data, 0o755);
        try {
          await expect(
            promisify(execFile)(binary, args, { ...options, timeout: 5000 }),
          ).rejects.toMatchObject({
            code: 1,
            stderr: expect.stringContaining("owner-private"),
          });
        } finally {
          chmodSync(env.data, 0o700);
        }
      }
      await launch();
      const endpoint =
        process.platform === "win32"
          ? readFileSync(join(env.data, "daemon-v1.endpoint"), "utf8")
          : join(env.data, "daemon-v1.sock");
      if (process.platform !== "win32")
        expect(statSync(endpoint).mode & 0o777).toBe(0o600);
      if (
        process.platform !== "win32" &&
        process.env.CTXFLOW_TEST_DISTINCT_UID === "1"
      ) {
        // Run under the runner's existing nobody account. Use system Perl so
        // the probe can start even if the Node tool cache is private.
        const probe = `
          use Socket qw(AF_UNIX SOCK_STREAM sockaddr_un);
          use Errno qw(EACCES);
          exit 11 if $> == $ARGV[1];
          socket(my $sock, AF_UNIX, SOCK_STREAM, 0) or exit 15;
          alarm 4;
          exit 12 if connect($sock, sockaddr_un($ARGV[0]));
          exit($! == EACCES ? 0 : 13);
        `;
        await promisify(execFile)(
          "sudo",
          [
            "-n",
            "-u",
            "nobody",
            "--",
            "/usr/bin/perl",
            "-e",
            probe,
            endpoint,
            String(process.getuid?.()),
          ],
          { ...options, timeout: 8000 },
        );
      }

      if (
        process.platform === "win32" &&
        process.env.CTXFLOW_TEST_DISTINCT_SID === "1"
      ) {
        const probe = fileURLToPath(
          new URL("./windows-pipe-access.ps1", import.meta.url),
        );
        // The CI shell is PowerShell 7. Windows PowerShell must discover its
        // own built-in Security and LocalAccounts modules for this test.
        const probeEnv = Object.fromEntries(
          Object.entries(options.env).filter(
            ([name]) => name.toLowerCase() !== "psmodulepath",
          ),
        );
        await promisify(execFile)(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-File", probe, endpoint],
          { ...options, env: probeEnv, timeout: 25_000 },
        );
      }

      const partial = createConnection(endpoint);
      await once(partial, "connect");
      const partialClosed = once(partial, "close");
      partial.write('{"partial":');
      partial.destroy();
      await partialClosed;

      const malformed = createConnection(endpoint).setEncoding("utf8");
      malformed.setTimeout(4500, () =>
        malformed.destroy(new Error("IPC test timed out.")),
      );
      let rejected = "";
      malformed.on("data", (chunk) => {
        rejected += chunk;
      });
      const malformedClosed = once(malformed, "close");
      malformed.write("{\n");
      await malformedClosed;
      expect(JSON.parse(rejected)).toMatchObject({
        id: null,
        error: { code: "invalid_request" },
      });

      const oversized = createConnection(endpoint).setEncoding("utf8");
      oversized.setTimeout(4500, () =>
        oversized.destroy(new Error("IPC test timed out.")),
      );
      let reply = "";
      oversized.on("data", (chunk) => {
        reply += chunk;
      });
      const oversizedClosed = once(oversized, "close");
      oversized.write("x".repeat(16 * 1024 + 1) + "\n");
      await oversizedClosed;
      expect(JSON.parse(reply)).toMatchObject({
        error: { code: "invalid_request" },
      });

      await Promise.all([
        nativeRequest(env.data, {
          method: "registerSession",
          params: { projectId: first.id, sessionId: firstSession.id },
        }),
        nativeRequest(env.data, {
          method: "registerSession",
          params: { projectId: second.id, sessionId: secondSession.id },
        }),
      ]);
      const health = await Promise.all(
        Array.from({ length: 6 }, () => nativeHealth(env.data)),
      );
      expect(health.every((status) => status.activeSessions === 2)).toBe(true);
      const params = { projectId: first.id, sessionId: firstSession.id, after };
      await expect(
        watchContext(env.data, { ...params, sessionId: secondSession.id }),
      ).rejects.toThrow("not_found");
      new ContextWorkflow(env.project, env.data).capture({
        category: "decision",
        content: "Keep the committed replay across daemon restart",
      });
      const beforeCrash = await watchContext(env.data, params);
      expect(beforeCrash.events).toHaveLength(1);
      child?.kill("SIGKILL");
      await closed;
      await launch();
      expect((await nativeHealth(env.data)).activeSessions).toBe(0);
      // Registration is in memory. The lease, committed event, and watch
      // position come from SQLite and must survive killing the process.
      expect(await watchContext(env.data, params)).toEqual(beforeCrash);
      await nativeRequest(env.data, { method: "shutdown" });
      expect(await closed).toEqual([0, null]);
      await expect(nativeHealth(env.data)).rejects.toThrow();
    } catch (error) {
      if (stderr) console.error(stderr);
      throw error;
    } finally {
      if (child && child.exitCode === null && child.signalCode === null)
        child.kill("SIGKILL");
      await closed?.catch(() => undefined);
      env.clean();
    }
  },
  65_000,
);
