import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { EventEmitter } from "node:events";
import {
  closeSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  watch,
  writeFileSync,
} from "node:fs";
import {
  createConnection,
  createServer,
  type Server,
  type Socket,
} from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  ensurePrivateDirectory,
  isFsError,
  statIfPresent,
  verifyPrivateMode,
} from "@ctxflow/core";
import { openStorage } from "@ctxflow/storage";
import { LocalEventBus } from "@ctxflow/sync";
import { z } from "zod";
import {
  liveStatusResult,
  type WatchParams,
  watchResult,
} from "./live-protocol.js";
import { nativeRequest, requestSchema, responseSchema } from "./native.js";

export * from "./native.js";

const healthSchema = z.strictObject({
  ok: z.literal(true),
  pid: z.number().int().positive(),
  schemaVersion: z.number().int().positive(),
  eventSequence: z.number().int().nonnegative(),
});
type Health = z.infer<typeof healthSchema>;
type LiveRequest = Extract<
  z.infer<typeof requestSchema>,
  { method: "watchContext" | "liveStatus" }
>;
type Request = "health" | "stop" | LiveRequest;
const waitMs = 1400;
const maxBytes = 512;
const timeout = 1200;
const isWindows = process.platform === "win32";
const descriptor = (directory: string) => join(directory, "daemon.endpoint");

function pipeName(secret: string): string {
  return `\\\\.\\pipe\\ctxflow-${secret}`;
}

function socketPath(directory: string, filename: string): string {
  const path = join(directory, filename);
  if (Buffer.byteLength(path) > 103)
    throw new Error(
      "Set CTXFLOW_DATA_DIR to a shorter absolute path for Unix sockets.",
    );
  return path;
}

function clientEndpoint(directory: string): { path: string; key?: string } {
  ensurePrivateDirectory(directory);
  if (!isWindows) return { path: socketPath(directory, "daemon.sock") };
  const path = descriptor(directory);
  const info = statIfPresent(path);
  if (!info?.isFile() || info.size !== 128)
    throw new Error("No daemon endpoint is available.");
  const secret = readFileSync(path, "utf8");
  if (!/^[a-f0-9]{128}$/.test(secret))
    throw new Error("The daemon endpoint is invalid.");
  return { path: pipeName(secret.slice(0, 64)), key: secret.slice(64) };
}

function listen(server: Server, path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ path, readableAll: false, writableAll: false }, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

// Windows pipe names can be enumerated. Prove possession of a separate key
// from the private data directory and bind the proof to a fresh challenge.
function proof(key: string, nonce: string, command: string): Buffer {
  return createHmac("sha256", Buffer.from(key, "hex"))
    .update(nonce)
    .update(command)
    .digest();
}

function getRequest(
  socket: Socket,
  receive: (request: Request) => void,
  key?: string,
): void {
  let input = "";
  const nonce = key ? randomBytes(32).toString("hex") : "";
  const deadline = setTimeout(() => socket.destroy(), timeout).unref();
  socket.once("close", () => clearTimeout(deadline));
  socket.setEncoding("utf8");
  if (key) socket.write(nonce + "\n");
  socket.on("error", () => socket.destroy());
  socket.on("data", (chunk: string) => {
    input += chunk;
    if (Buffer.byteLength(input) > maxBytes) {
      socket.destroy();
    } else if (input.includes("\n")) {
      socket.removeAllListeners("data");
      const match =
        /^(health|stop|live [a-zA-Z0-9_-]+)(?: ([a-f0-9]{64}))?\n$/.exec(input);
      const command = match?.[1];
      const mac = match?.[2];
      const authorized = key
        ? mac &&
          command &&
          timingSafeEqual(Buffer.from(mac, "hex"), proof(key, nonce, command))
        : !mac;
      clearTimeout(deadline);
      if (authorized && (command === "health" || command === "stop")) {
        receive(command);
        return;
      }
      if (authorized && command?.startsWith("live ")) {
        try {
          const parsed = requestSchema.parse(
            JSON.parse(
              Buffer.from(command.slice(5), "base64url").toString("utf8"),
            ),
          );
          if (
            parsed.method === "watchContext" ||
            parsed.method === "liveStatus"
          ) {
            receive(parsed);
            return;
          }
        } catch {
          // Malformed or unauthenticated frames reveal no information.
        }
      }
      socket.end('{"ok":false}\n');
    }
  });
}

function request(
  endpoint: { path: string; key?: string },
  command: string,
  signal?: AbortSignal,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path: endpoint.path, signal });
    const deadline = setTimeout(
      () => socket.destroy(new Error("Daemon request timed out.")),
      command.startsWith("live ") ? 3500 : timeout,
    ).unref();
    let result = "";
    let awaitingChallenge = endpoint.key !== undefined;
    socket.setEncoding("utf8");
    socket.on("error", reject);
    socket.once("connect", () => {
      if (!endpoint.key) socket.write(command + "\n");
    });
    socket.on("data", (chunk: string) => {
      result += chunk;
      if (
        Buffer.byteLength(result) > (awaitingChallenge ? maxBytes : 16 * 1024)
      ) {
        socket.destroy(new Error("Invalid daemon response."));
      } else if (awaitingChallenge && result.includes("\n") && endpoint.key) {
        const nonce = result.slice(0, -1);
        if (!/^[a-f0-9]{64}$/.test(nonce)) {
          socket.destroy(new Error("Invalid daemon authentication challenge."));
          return;
        }
        result = "";
        awaitingChallenge = false;
        socket.write(
          command +
            " " +
            proof(endpoint.key, nonce, command).toString("hex") +
            "\n",
        );
      }
    });
    socket.once("close", () => {
      clearTimeout(deadline);
      try {
        resolve(JSON.parse(result));
      } catch {
        reject(new Error("Invalid daemon response."));
      }
    });
  });
}

export async function daemonHealth(
  directory: string,
): Promise<Health | undefined> {
  try {
    return healthSchema.parse(
      await request(clientEndpoint(directory), "health"),
    );
  } catch {
    return undefined;
  }
}

export async function stopDaemon(directory: string): Promise<void> {
  z.strictObject({ ok: z.literal(true) }).parse(
    await request(clientEndpoint(directory), "stop"),
  );
}

async function liveRequest(
  directory: string,
  command:
    | { method: "watchContext"; params: WatchParams }
    | { method: "liveStatus"; params: { projectId: string } },
  signal?: AbortSignal,
) {
  let endpoint: ReturnType<typeof clientEndpoint> | undefined;
  try {
    endpoint = clientEndpoint(directory);
  } catch {
    /* Native uses its own endpoint. */
  }
  if (
    !endpoint ||
    (process.platform !== "win32" && !statIfPresent(endpoint.path))
  )
    return nativeRequest(directory, command, signal);
  const message = requestSchema.parse({
    ...command,
    version: 1,
    id: randomUUID(),
  });
  let result: unknown;
  try {
    result = await request(
      endpoint,
      "live " + Buffer.from(JSON.stringify(message)).toString("base64url"),
      signal,
    );
  } catch (error) {
    // A crashed compatibility daemon can leave its descriptor behind even
    // after the native daemon has acquired the shared instance lock.
    if (
      !signal?.aborted &&
      (isFsError(error, "ENOENT") || isFsError(error, "ECONNREFUSED"))
    )
      return nativeRequest(directory, command, signal);
    throw error;
  }
  const reply = responseSchema.parse(result);
  if (reply.id !== message.id) throw new Error("Invalid daemon response ID.");
  if ("error" in reply) throw new Error(reply.error.message);
  return reply.result;
}

/** One bounded subscription. Aborting its socket unsubscribes immediately. */
export async function watchContext(
  directory: string,
  params: WatchParams,
  signal?: AbortSignal,
) {
  return watchResult.parse(
    await liveRequest(directory, { method: "watchContext", params }, signal),
  );
}

export async function liveDaemonStatus(directory: string, projectId: string) {
  try {
    return liveStatusResult.parse(
      await liveRequest(directory, {
        method: "liveStatus",
        params: { projectId },
      }),
    );
  } catch {
    return undefined;
  }
}

export async function checkIpc(directory: string): Promise<void> {
  ensurePrivateDirectory(directory);
  const secret = randomBytes(32).toString("hex");
  const endpoint = isWindows
    ? pipeName(secret)
    : socketPath(directory, `p-${secret.slice(0, 12)}`);
  const key = isWindows ? randomBytes(32).toString("hex") : undefined;
  const server = createServer((socket) =>
    getRequest(socket, () => socket.end('{"ok":true}\n'), key),
  );
  await listen(server, endpoint);
  try {
    z.strictObject({ ok: z.literal(true) }).parse(
      await request(
        key ? { path: endpoint, key } : { path: endpoint },
        "health",
      ),
    );
  } finally {
    await closeServer(server);
  }
}

// A separate SQLite file provides a cross-process lock released by the OS
// after a crash, without holding a write lock on project storage.
function acquireInstanceLock(directory: string): DatabaseSync {
  const path = join(directory, "daemon-lock.sqlite");
  try {
    closeSync(openSync(path, "wx", 0o600));
  } catch (error) {
    if (!isFsError(error, "EEXIST")) throw error;
  }
  const info = statIfPresent(path);
  if (!info?.isFile())
    throw new Error("The daemon lock requires a regular file.");
  verifyPrivateMode(info, 0o177);
  const lock = new DatabaseSync(path);
  try {
    lock.exec("BEGIN IMMEDIATE");
    return lock;
  } catch (error) {
    lock.close();
    if (error instanceof Error && "errcode" in error && error.errcode === 5) {
      throw new Error(
        "A CtxFlow daemon is already running for this data directory.",
      );
    }
    throw error;
  }
}

export async function startDaemon(
  directory: string,
): Promise<{ stop: () => Promise<void>; closed: Promise<void> }> {
  ensurePrivateDirectory(directory, true);
  const lock = acquireInstanceLock(directory);
  let store: ReturnType<typeof openStorage> | undefined;
  let server: Server | undefined;
  let temp: string | undefined;
  let watcher: ReturnType<typeof watch> | undefined;
  let marker: string | undefined;
  let debounce: NodeJS.Timeout | undefined;
  const changes = new EventEmitter().setMaxListeners(32);
  const subscribers = new Map<string, number>();
  const sockets = new Set<Socket>();
  const closed = Promise.withResolvers<void>();
  let stopping: Promise<void> | undefined;

  async function cleanup() {
    try {
      if (debounce) clearTimeout(debounce);
      watcher?.close();
      if (marker) {
        try {
          rmSync(marker, { force: true });
        } catch {
          /* A later daemon can reuse the marker after acquiring the instance lock. */
        }
      }
      for (const socket of sockets) socket.destroy();
      if (server?.listening) await closeServer(server);
      if (temp) rmSync(temp, { force: true });
      if (isWindows) rmSync(descriptor(directory), { force: true });
    } finally {
      try {
        store?.close();
      } finally {
        lock.close();
      }
    }
  }

  function stop(): Promise<void> {
    stopping ??= cleanup().finally(() => closed.resolve());
    return stopping;
  }

  try {
    const secret = randomBytes(32).toString("hex");
    const key = isWindows ? randomBytes(32).toString("hex") : undefined;
    const endpoint = isWindows
      ? pipeName(secret)
      : socketPath(directory, "daemon.sock");
    if (!isWindows) {
      const stale = statIfPresent(endpoint);
      if (stale && !stale.isSocket())
        throw new Error("Move the unexpected file at daemon.sock and retry.");
      // Holding the instance lock makes removal safe after an unclean shutdown.
      if (stale) rmSync(endpoint);
    }
    store = openStorage(directory);
    const database = store;
    const bus = new LocalEventBus(database.events);
    const { schemaVersion } = database.health();
    try {
      const signal = join(directory, "sync.signal");
      try {
        closeSync(openSync(signal, "wx", 0o600));
      } catch (error) {
        if (!isFsError(error, "EEXIST")) throw error;
      }
      const info = statIfPresent(signal);
      if (info?.isFile() && info.size <= 1) {
        verifyPrivateMode(info, 0o177);
        marker = signal;
      }
    } catch {
      // An unavailable wake marker leaves bounded SQLite replay intact.
    }
    try {
      // Windows can report a long filename for a watched 8.3 path alias.
      const watchDirectory = isWindows
        ? realpathSync.native(directory)
        : directory;
      watcher = watch(
        watchDirectory,
        { persistent: false },
        (_event, filename) => {
          if (
            filename &&
            filename !== "context.sqlite-wal" &&
            filename !== "context.sqlite" &&
            filename !== "sync.signal"
          )
            return;
          debounce ??= setTimeout(() => {
            debounce = undefined;
            changes.emit("commit");
          }, 35).unref();
        },
      );
      watcher.on("error", () => watcher?.close());
    } catch {
      // The bounded end-of-wait read recovers from unavailable wakeups.
    }

    function serveLive(socket: Socket, request: LiveRequest) {
      const { id, params } = request;
      const respond = (result: unknown) =>
        socket.end(JSON.stringify({ version: 1, id, result }) + "\n");
      const reject = (code: string, message: string) =>
        socket.end(
          JSON.stringify({ version: 1, id, error: { code, message } }) + "\n",
        );
      if (request.method === "liveStatus") {
        if (!database.projects.get(params.projectId))
          reject("not_found", "Project unavailable.");
        else respond({ subscriptions: subscribers.get(params.projectId) ?? 0 });
        return;
      }

      const { projectId, sessionId, after } = request.params;
      const initial = new Date().toISOString();
      const session = database.live.session(
        projectId,
        sessionId,
        initial,
        initial,
      );
      if (!session || session.state === "ended" || session.state === "stale") {
        reject("not_found", "Active session unavailable.");
        return;
      }
      subscribers.set(projectId, (subscribers.get(projectId) ?? 0) + 1);
      const deadline = setTimeout(() => check(true), waitMs).unref();
      socket.once("close", () => {
        clearTimeout(deadline);
        changes.off("commit", check);
        const count = (subscribers.get(projectId) ?? 1) - 1;
        if (count) subscribers.set(projectId, count);
        else subscribers.delete(projectId);
      });
      function check(final = false) {
        if (socket.destroyed || socket.writableEnded) return;
        try {
          database.live.snapshot(() => {
            const time = new Date().toISOString();
            const latest = database.live.session(
              projectId,
              sessionId,
              time,
              time,
            );
            if (
              !latest ||
              latest.state === "stale" ||
              latest.state === "ended" ||
              latest.branchId !== session?.branchId ||
              latest.worktreeId !== session?.worktreeId
            ) {
              reject("not_found", "Session scope changed. Subscribe again.");
              return;
            }
            const floor = database.live.floor(projectId);
            const gap = after < floor;
            const events = database.live
              .events(latest, Math.max(after, floor), 12, true)
              .map(({ id, sequence, kind }) => ({ id, sequence, kind }));
            if (events.length || gap || final) respond({ events, gap });
          });
        } catch {
          reject("unavailable", "Live event stream unavailable.");
        }
      }
      changes.on("commit", check);
      check();
    }

    server = createServer((socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
      getRequest(
        socket,
        (command) => {
          if (command === "stop") {
            socket.end('{"ok":true}\n', () => {
              void stop().catch(reportError);
            });
          } else if (command !== "health") {
            try {
              serveLive(socket, command);
            } catch {
              socket.end(
                JSON.stringify({
                  version: 1,
                  id: command.id,
                  error: {
                    code: "unavailable",
                    message: "Live event stream unavailable.",
                  },
                }) + "\n",
              );
            }
          } else {
            try {
              socket.end(
                `${JSON.stringify({ ok: true, pid: process.pid, schemaVersion, eventSequence: bus.position() })}\n`,
              );
            } catch {
              socket.end('{"ok":false}\n');
            }
          }
        },
        key,
      );
    });
    server.maxConnections = 32;
    await listen(server, endpoint);
    server.on("error", (error) => {
      reportError(error);
      void stop().catch(reportError);
    });
    if (key) {
      // Publish the endpoint only after the server is ready for connections.
      temp = join(directory, `daemon-${secret.slice(0, 12)}.tmp`);
      writeFileSync(temp, secret + key, { flag: "wx", mode: 0o600 });
      renameSync(temp, descriptor(directory));
      temp = undefined;
    }
    return { stop, closed: closed.promise };
  } catch (error) {
    await stop();
    throw error;
  }
}

function reportError(error: unknown): void {
  process.exitCode = 1;
  console.error(
    error instanceof Error ? error.message : "CtxFlow daemon failed.",
  );
}
