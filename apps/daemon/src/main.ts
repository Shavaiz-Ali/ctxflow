import { parseArgs } from "node:util";
import { dataDirectory } from "@ctxflow/core";
import { startDaemon, stopDaemon } from "./index.js";

try {
  const { positionals } = parseArgs({ allowPositionals: true });
  const [command = "start"] = positionals;
  if (positionals.length > 1 || (command !== "start" && command !== "stop")) {
    throw new Error("Use the daemon start or stop command.");
  }
  if (command === "stop") {
    await stopDaemon(dataDirectory());
  } else {
    const daemon = await startDaemon(dataDirectory());
    const stop = () => {
      void daemon.stop().catch(fail);
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    console.error("CtxFlow daemon is listening.");
    await daemon.closed;
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
} catch (error) {
  fail(error);
}

function fail(error: unknown): void {
  console.error(
    error instanceof Error ? error.message : "CtxFlow daemon failed.",
  );
  process.exitCode = 1;
}
