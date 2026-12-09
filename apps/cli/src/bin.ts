#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { supportedNode } from "@ctxflow/core";

const { version } = JSON.parse(
  readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
) as { version: string };
// Check compatibility before importing the daemon's native SQLite module.
if (!supportedNode()) {
  console.error("CtxFlow requires Node.js 26 LTS or Node.js 24.14+.");
  process.exitCode = 1;
} else {
  const { runCli } = await import("./index.js");
  await runCli(version);
}
