import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeCodeAdapter } from "@ctxflow/adapter-claude-code";
import { codexAdapter } from "@ctxflow/adapter-codex";
import { expect, it } from "vitest";
import { fixture } from "./fixture.js";

it("detects project MCP configuration without changing it or claiming a connection", () => {
  const env = fixture();
  try {
    expect(claudeCodeAdapter.inspect(env.project).configuration).toBe(
      "missing",
    );
    writeFileSync(
      join(env.project, ".mcp.json"),
      '{"mcpServers":{"ctxflow":{"command":"node","args":["mcp.js"]}}}',
    );
    expect(claudeCodeAdapter.inspect(env.project)).toMatchObject({
      configuration: "configured",
      connected: false,
    });
    mkdirSync(join(env.project, ".codex"));
    const config = join(env.project, ".codex", "config.toml");
    writeFileSync(
      config,
      '[mcp_servers.ctxflow]\ncommand = "node"\nargs = ["mcp.js"]\n',
    );
    expect(codexAdapter.inspect(env.project)).toMatchObject({
      configuration: "configured",
      connected: false,
    });
    writeFileSync(config, "[mcp_servers.ctxflow]\ncommand = 42\n");
    expect(codexAdapter.inspect(env.project).configuration).toBe("invalid");
  } finally {
    env.clean();
  }
});
