import {
  type AgentAdapter,
  decodeHook,
  inspectAgent,
  promptSubmitOutput,
  providerHookEvents,
  readProjectConfiguration,
  serverConfiguration,
  sessionStartOutput,
} from "@ctxflow/core";
import { z } from "zod";

const provider = {
  id: "claude-code",
  displayName: "Claude Code",
  capabilities: {
    mcp: true,
    lifecycleHooks: true,
    sessionCapture: true,
    liveSync: true,
  },
};
const config = z.object({
  mcpServers: z.record(z.string(), z.unknown()).optional(),
});

const events = providerHookEvents["claude-code"];

export const claudeCodeAdapter: AgentAdapter = {
  provider,
  hook: {
    file: [".claude", "settings.local.json"],
    events,
    toolMatcher: "^(Write|Edit|MultiEdit|Bash|PowerShell)$",
    command: (command, args) => ({
      type: "command",
      command,
      args,
      timeout: 10,
    }),
    decode: (input) => decodeHook("claude-code", events, input),
    startupContext: sessionStartOutput,
    refreshContext: promptSubmitOutput,
  },
  mcpEntry: (contents) =>
    config.parse(JSON.parse(contents)).mcpServers?.ctxflow,
  mcpConfiguration(launch) {
    return {
      file: ".mcp.json",
      contents: JSON.stringify(
        { mcpServers: { ctxflow: { ...launch, type: "stdio" } } },
        null,
        2,
      ),
    };
  },
  inspect(projectRoot, options) {
    const configuration = readProjectConfiguration(
      projectRoot,
      [".mcp.json"],
      (content) => {
        const parsed = config.safeParse(JSON.parse(content));
        return parsed.success
          ? serverConfiguration(parsed.data.mcpServers?.ctxflow)
          : "invalid";
      },
    );
    return inspectAgent(
      provider,
      projectRoot,
      configuration,
      options?.version === true,
    );
  },
};
