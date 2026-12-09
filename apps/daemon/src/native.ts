import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensurePrivateDirectory, statIfPresent } from "@ctxflow/core";
import { openStorage } from "@ctxflow/storage";
import { z } from "zod";
import {
  liveStatusParams,
  liveStatusResult,
  watchParams,
  watchResult,
} from "./live-protocol.js";

const version = 1;
const limit = 16 * 1024;
const timeout = 3500;
const identifier = z.uuid();
const session = z.strictObject({
  projectId: identifier,
  sessionId: identifier,
});
const event = z.strictObject({
  projectId: identifier,
  eventId: identifier,
  eventType: z.enum([
    "project.registered",
    "session.started",
    "session.ended",
    "context.created",
    "context.updated",
    "context.deleted",
    "snapshot.created",
    "handoff.created",
  ]),
});
const fields = { version: z.literal(version), id: identifier };
export const requestSchema = z.discriminatedUnion("method", [
  z.strictObject({ ...fields, method: z.literal("negotiate") }),
  z.strictObject({ ...fields, method: z.literal("health") }),
  z.strictObject({ ...fields, method: z.literal("shutdown") }),
  z.strictObject({
    ...fields,
    method: z.literal("registerSession"),
    params: session,
  }),
  z.strictObject({
    ...fields,
    method: z.literal("unregisterSession"),
    params: session,
  }),
  z.strictObject({
    ...fields,
    method: z.literal("notifyEvent"),
    params: event,
  }),
  z.strictObject({
    ...fields,
    method: z.literal("watchContext"),
    params: watchParams,
  }),
  z.strictObject({
    ...fields,
    method: z.literal("liveStatus"),
    params: liveStatusParams,
  }),
  z.strictObject({
    ...fields,
    method: z.literal("subscribe"),
    params: z.strictObject({
      projectId: identifier,
      after: z.number().int().min(0),
    }),
  }),
]);
const healthSchema = z.strictObject({
  pid: z.number().int().positive(),
  schemaVersion: z.number().int().positive(),
  eventSequence: z.number().int().nonnegative(),
  activeSessions: z.number().int().nonnegative(),
  gitChanges: z.number().int().nonnegative(),
});
const errorSchema = z.strictObject({
  code: z.enum([
    "invalid_request",
    "unsupported_version",
    "not_found",
    "unavailable",
    "not_supported",
  ]),
  message: z.string(),
});
const reply = { version: z.literal(version), id: identifier.nullable() };
export const responseSchema = z.union([
  z.strictObject({
    ...reply,
    result: z.union([
      healthSchema,
      watchResult,
      liveStatusResult,
      z.strictObject({ accepted: z.literal(true) }),
      z.strictObject({ versions: z.tuple([z.literal(version)]) }),
    ]),
  }),
  z.strictObject({ ...reply, error: errorSchema }),
]);
export type Method =
  z.infer<typeof requestSchema> extends infer Request
    ? Request extends z.infer<typeof requestSchema>
      ? Omit<Request, "id" | "version">
      : never
    : never;

function endpoint(directory: string) {
  ensurePrivateDirectory(directory);
  if (process.platform !== "win32") return join(directory, "daemon-v1.sock");
  const path = join(directory, "daemon-v1.endpoint");
  const info = statIfPresent(path);
  if (!info?.isFile() || info.size > 256)
    throw new Error("The native daemon endpoint is unavailable.");
  const address = readFileSync(path, "utf8");
  const prefix = "\\\\.\\pipe\\ctxflow-v1-";
  if (
    !address.startsWith(prefix) ||
    !identifier.safeParse(address.slice(prefix.length)).success
  ) {
    throw new Error("Invalid native daemon endpoint.");
  }
  return address;
}

export async function nativeRaw(
  directory: string,
  request: unknown,
  signal?: AbortSignal,
) {
  const path = endpoint(directory);
  const text = JSON.stringify(request) + "\n";
  if (Buffer.byteLength(text) > limit)
    throw new Error("IPC request is too large.");
  return new Promise<z.infer<typeof responseSchema>>((resolve, reject) => {
    const socket = createConnection({ path, signal });
    let raw = "";
    const deadline = setTimeout(
      () => socket.destroy(new Error("Native daemon request timed out.")),
      timeout,
    ).unref();
    socket.setEncoding("utf8");
    socket.once("connect", () => socket.write(text));
    socket.once("error", reject);
    socket.on("data", (chunk: string) => {
      raw += chunk;
      if (Buffer.byteLength(raw) > limit)
        socket.destroy(new Error("IPC response is too large."));
      else if (raw.endsWith("\n")) {
        try {
          resolve(responseSchema.parse(JSON.parse(raw)));
        } catch (error) {
          reject(error);
        }
        socket.destroy();
      }
    });
    socket.once("close", () => {
      clearTimeout(deadline);
      reject(new Error("The native daemon closed the connection."));
    });
  });
}

export async function nativeRequest(
  directory: string,
  method: Method,
  signal?: AbortSignal,
) {
  const id = randomUUID();
  const result = await nativeRaw(
    directory,
    requestSchema.parse({ ...method, version, id }),
    signal,
  );
  if (result.id !== id) throw new Error("Invalid native daemon response ID.");
  if ("error" in result)
    throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.result;
}

export async function nativeHealth(directory: string) {
  return healthSchema.parse(
    await nativeRequest(directory, { method: "health" }),
  );
}

const nativeFilename =
  process.platform === "win32" ? "ctxflow-daemon.exe" : "ctxflow-daemon";

/** Verify the packaged binary before allowing automatic selection. */
export function packagedNativeBinary(): string | undefined {
  const path = fileURLToPath(
    new URL(
      `../../../native/${process.platform}-${process.arch}/${nativeFilename}`,
      import.meta.url,
    ),
  );
  const info = statIfPresent(path);
  if (!info) return;
  const manifest = join(dirname(path), "build.json");
  const metadata = statIfPresent(manifest);
  if (
    !info.isFile() ||
    info.size > 64 * 1024 * 1024 ||
    !metadata?.isFile() ||
    metadata.size > 8192
  )
    throw new Error(
      "The packaged native daemon or its build manifest is invalid. Reinstall the verified artifact.",
    );
  const schema = z.object({
    format: z.literal(1),
    target: z.literal(`${process.platform}-${process.arch}`),
    version: z.string(),
    size: z.literal(info.size),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  });
  let build: z.infer<typeof schema>;
  try {
    build = schema.parse(JSON.parse(readFileSync(manifest, "utf8")));
  } catch {
    throw new Error(
      "The packaged native daemon build manifest is invalid. Reinstall the verified artifact.",
    );
  }
  const pkg = JSON.parse(
    readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
  ) as { version: string };
  if (build.version !== pkg.version)
    throw new Error(
      "The packaged native daemon version does not match the CLI.",
    );
  // This checks consistency within the local package. Verify publisher
  // provenance against GitHub or npm before installing a release artifact.
  if (
    createHash("sha256").update(readFileSync(path)).digest("hex") !==
    build.sha256
  )
    throw new Error(
      "The packaged native daemon failed checksum validation. Reinstall the verified artifact.",
    );
  return path;
}

export function nativeBinary() {
  const override = process.env.CTXFLOW_DAEMON_BIN;
  if (override && !isAbsolute(override))
    throw new Error("Set CTXFLOW_DAEMON_BIN to an absolute executable path.");
  if (override) {
    if (statIfPresent(override)?.isFile()) return override;
    throw new Error(
      "CTXFLOW_DAEMON_BIN does not point to a regular executable.",
    );
  }
  const packaged = packagedNativeBinary();
  if (packaged) return packaged;
  for (const profile of ["release", "debug"]) {
    const path = fileURLToPath(
      new URL(`../../../target/${profile}/${nativeFilename}`, import.meta.url),
    );
    if (path && statIfPresent(path)?.isFile()) return path;
  }
  throw new Error(
    "No native daemon for this installation. Install a verified platform artifact, build with cargo build --locked -p ctxflow-daemon, or set CTXFLOW_DAEMON_BIN. Use ctxflow daemon start --node for the Node daemon.",
  );
}

export async function runNative(
  directory: string,
  worktree?: string,
  binary = nativeBinary(),
) {
  openStorage(directory).close();
  const args = ["--data-dir", directory];
  if (worktree) args.push("--watch-worktree", resolve(worktree));
  try {
    // Windows can throw synchronously when policy blocks the executable.
    // Launch and wait inside the same error handler to also cover async errors.
    const child = spawn(binary, args, { stdio: "inherit", windowsHide: true });
    const stop = () => {
      void nativeRequest(directory, { method: "shutdown" }).catch(() =>
        child.kill(),
      );
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    try {
      const [code] = await once(child, "exit");
      if (code !== 0)
        throw new Error("The native daemon exited with an error.");
    } finally {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (
      process.platform === "win32" &&
      (code === "EACCES" || code === "EPERM" || code === "UNKNOWN")
    )
      throw new Error(
        "Windows could not start the native daemon. Check the Windows Application Control logs or use ctxflow daemon start --node.",
        { cause: error },
      );
    throw error;
  }
}
