#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { resolveProject } from "@ctxflow/context-engine";
import { dataDirectory, id, providerIdSchema } from "@ctxflow/core";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createMcpServer } from "./index.js";

try {
  const { values } = parseArgs({
    options: {
      project: { type: "string" },
      provider: { type: "string" },
      session: { type: "string" },
    },
  });
  const directory = dataDirectory();
  const project = resolveProject(values.project ?? process.cwd(), directory);
  const { version } = JSON.parse(
    readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
  ) as { version: string };
  const provider = providerIdSchema.optional().parse(values.provider);
  const sessionId = id.optional().parse(values.session);
  const handle = serveStdio(() =>
    createMcpServer(project, directory, version, {
      ...(provider ? { provider } : {}),
      ...(sessionId ? { sessionId } : {}),
    }),
  );
  const close = () => {
    void handle.close().catch(() => {
      console.error("CtxFlow MCP shutdown failed.");
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
} catch {
  console.error(
    "Could not start CtxFlow MCP. Check the --project directory and CTXFLOW_DATA_DIR.",
  );
  process.exitCode = 1;
}
