import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import {
  acknowledgeLiveDelivery,
  BranchContext,
  ContextWorkflow,
  initializeProject,
  prepareLiveDelivery,
} from "@ctxflow/context-engine";
import { now } from "@ctxflow/core";
import {
  liveDaemonStatus,
  nativeBinary,
  nativeHealth,
  nativeRaw,
  nativeRequest,
  requestSchema,
  responseSchema,
  watchContext,
} from "@ctxflow/daemon";
import { openStorage, schemaVersion } from "@ctxflow/storage";
import {
  fromJsonSchema,
  type JsonSchemaType,
} from "@modelcontextprotocol/client";
import { expect, it } from "vitest";
import { fixture } from "./fixture.js";

it("validates the canonical IPC fixtures in TypeScript", async () => {
  const fixtures = JSON.parse(
    readFileSync(
      new URL("../protocol/v1/fixtures.json", import.meta.url),
      "utf8",
    ),
  ) as {
    requests: unknown[];
    responses: unknown[];
  };
  const canonical = fromJsonSchema(
    JSON.parse(
      readFileSync(
        new URL("../protocol/v1/messages.schema.json", import.meta.url),
        "utf8",
      ),
    ) as JsonSchemaType,
  );
  for (const message of [...fixtures.requests, ...fixtures.responses]) {
    expect(await canonical["~standard"].validate(message)).toHaveProperty(
      "value",
    );
  }
  for (const request of fixtures.requests)
    expect(requestSchema.safeParse(request).success).toBe(true);
  for (const response of fixtures.responses)
    expect(responseSchema.safeParse(response).success).toBe(true);
  expect(
    requestSchema.safeParse({
      ...requestSchema.parse(fixtures.requests[0]),
      version: 2,
    }).success,
  ).toBe(false);
});

const available = (() => {
  try {
    nativeBinary();
    return true;
  } catch {
    return false;
  }
})();

it.skipIf(!available && process.env.CTXFLOW_REQUIRE_NATIVE !== "1")(
  "negotiates authenticated local IPC with the Rust daemon and validates committed registrations",
  async () => {
    const bin = nativeBinary();
    const env = fixture();
    const git = (...args: string[]) =>
      promisify(execFile)("git", args, {
        cwd: env.project,
        windowsHide: true,
        timeout: 8000,
      });
    await git("init", "--quiet", "-b", "main");
    await git(
      "-c",
      "user.name=CtxFlow",
      "-c",
      "user.email=ctxflow@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--allow-empty",
      "-m",
      "base",
    );
    await git("branch", "isolated");
    const project = initializeProject(env.project, env.data);
    const store = openStorage(env.data);
    const capture = new BranchContext(store, env.data);
    const session = capture.startSession(env.project, "codex");
    const branchId = session.startingBranchId ?? null;
    const activity = store.events.history(
      project.id,
      branchId,
      session.id,
      1,
    )[0];
    store.close();

    const options = { env: env.env, windowsHide: true };
    const args = ["--data-dir", env.data];
    const child = spawn(bin, args, {
      ...options,
      stdio: ["ignore", "ignore", "pipe"],
    });
    const exit = once(child, "exit");
    let stderr = "";
    child.stderr.on("data", (data) => {
      stderr += String(data);
    });
    try {
      await expect
        .poll(async () => nativeHealth(env.data).catch(() => undefined), {
          timeout: 8000,
        })
        .toMatchObject({ pid: child.pid, schemaVersion, eventSequence: 2 });
      await expect(
        promisify(execFile)(bin, args, { ...options, timeout: 7000 }),
      ).rejects.toMatchObject({
        stderr: expect.stringContaining("already running"),
      });
      expect(await nativeRequest(env.data, { method: "negotiate" })).toEqual({
        versions: [1],
      });
      const invalidId = randomUUID();
      expect(
        await nativeRaw(env.data, {
          version: 99,
          id: invalidId,
          method: "health",
        }),
      ).toMatchObject({
        id: invalidId,
        error: { code: "unsupported_version" },
      });
      expect(
        await nativeRaw(env.data, {
          version: 1,
          id: invalidId,
          method: "health",
          extra: true,
        }),
      ).toMatchObject({ id: invalidId, error: { code: "invalid_request" } });
      expect(
        await nativeRaw(env.data, {
          version: 1,
          id: invalidId,
          method: "notifyEvent",
          params: {
            projectId: project.id,
            eventId: activity?.event.id,
            eventType: "unknown",
          },
        }),
      ).toMatchObject({ error: { code: "invalid_request" } });
      await expect(
        nativeRequest(env.data, {
          method: "registerSession",
          params: { projectId: randomUUID(), sessionId: session.id },
        }),
      ).rejects.toThrow("not_found");
      expect(
        await nativeRequest(env.data, {
          method: "registerSession",
          params: { projectId: project.id, sessionId: session.id },
        }),
      ).toEqual({ accepted: true });
      expect((await nativeHealth(env.data)).activeSessions).toBe(1);
      expect(
        await nativeRequest(env.data, {
          method: "notifyEvent",
          params: {
            projectId: project.id,
            eventId: activity?.event.id ?? randomUUID(),
            eventType: "session.started",
          },
        }),
      ).toEqual({ accepted: true });
      expect(
        await nativeRequest(env.data, {
          method: "unregisterSession",
          params: { projectId: project.id, sessionId: session.id },
        }),
      ).toEqual({ accepted: true });
      await expect(
        nativeRequest(env.data, {
          method: "subscribe",
          params: { projectId: project.id, after: 0 },
        }),
      ).rejects.toThrow("not_supported");
      const live = openStorage(env.data, "existing");
      try {
        live.live.observe({
          projectId: project.id,
          sessionId: session.id,
          branchId,
          worktreeId: session.worktreeId ?? null,
          head: null,
          seenAt: now(),
          leaseUntil: new Date(Date.now() + 30000).toISOString(),
        });
      } finally {
        live.close();
      }
      const params = { projectId: project.id, sessionId: session.id, after: 2 };
      const waiting = watchContext(env.data, params);
      await expect
        .poll(
          async () =>
            (await liveDaemonStatus(env.data, project.id))?.subscriptions,
          { timeout: 3000, interval: 25 },
        )
        .toBe(1);
      const workflow = new ContextWorkflow(env.project, env.data);
      workflow.capture({
        category: "decision",
        scope: "branch",
        branch: "isolated",
        content: "foreign branch evidence",
      });
      const captured = workflow.capture({
        category: "decision",
        scope: "branch",
        content: "native committed update",
      });
      const first = await waiting;
      const notification = first.events.length
        ? first
        : await watchContext(env.data, params);
      expect(notification.events).toHaveLength(1);
      expect(JSON.stringify(notification)).not.toContain(
        "native committed update",
      );
      expect(await watchContext(env.data, params)).toEqual(notification);
      const deliveryDb = openStorage(env.data, "existing");
      try {
        expect(
          deliveryDb.entries.get(project.id, captured.entry.id)?.content,
        ).toBe("native committed update");
        const offer = prepareLiveDelivery(
          deliveryDb,
          { ...params, branchId },
          false,
        );
        expect(offer?.text).toContain("native committed update");
        expect(offer?.text).not.toContain("foreign branch evidence");
        if (!offer?.offerId)
          throw new Error("Missing native test delivery offer.");
        expect(
          acknowledgeLiveDelivery(
            deliveryDb,
            project.id,
            session.id,
            offer.offerId,
          ),
        ).toBe(true);
        expect(
          prepareLiveDelivery(deliveryDb, { ...params, branchId }, false),
        ).toBeUndefined();
      } finally {
        deliveryDb.close();
      }
      await expect(
        watchContext(env.data, { ...params, projectId: randomUUID() }),
      ).rejects.toThrow("not_found");
      const cancel = new AbortController();
      const canceled = watchContext(
        env.data,
        { ...params, after: 100 },
        cancel.signal,
      );
      const canceledAssertion = expect(canceled).rejects.toThrow();
      cancel.abort();
      await canceledAssertion;

      expect(await nativeRequest(env.data, { method: "shutdown" })).toEqual({
        accepted: true,
      });
      expect(await exit).toEqual([0, null]);
      await expect(nativeHealth(env.data)).rejects.toThrow();
    } catch (error) {
      if (stderr) console.error(stderr);
      throw error;
    } finally {
      if (child.exitCode === null) child.kill();
      await exit.catch(() => undefined);
      env.clean();
    }
  },
  65_000,
);
