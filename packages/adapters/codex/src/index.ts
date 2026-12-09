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
import { parse } from "smol-toml";

const provider = {
  id: "codex",
  displayName: "Codex",
  capabilities: {
    mcp: true,
    lifecycleHooks: true,
    sessionCapture: true,
    liveSync: true,
  },
};

const events = providerHookEvents["codex"];

function mcpEntry(contents: string): unknown {
  const { mcp_servers: servers } = parse(contents);
  if (servers === undefined) return undefined;
  if (servers === null || typeof servers !== "object" || Array.isArray(servers))
    throw new Error("Invalid Codex MCP config.");
  // The TOML parser uses null-prototype tables; clone to plain objects
  // before comparing with the JSON-serialized reversible record.
  return Object.hasOwn(servers, "ctxflow")
    ? structuredClone(Reflect.get(servers, "ctxflow"))
    : undefined;
}

export const codexAdapter: AgentAdapter = {
  provider,
  hook: {
    file: [".codex", "hooks.json"],
    events,
    toolMatcher: "^(apply_patch|Bash|PowerShell)$",
    command(executable, args) {
      // Codex runs command-form hooks in a shell. Quote all install-time
      // arguments individually. Payload values never enter the command.
      const argv = [executable, ...args];
      const command = argv
        .map((part) => "'" + part.replaceAll("'", "'\\''") + "'")
        .join(" ");
      const commandWindows =
        "& " +
        argv.map((part) => "'" + part.replaceAll("'", "''") + "'").join(" ");
      return {
        type: "command",
        command,
        commandWindows,
        timeout: args.at(-1) === "SessionEnd" ? 3 : 10,
        ...(args.at(-1) === "SessionStart"
          ? { additionalContextLimit: 0 }
          : {}),
      };
    },
    decode: (input) => decodeHook("codex", events, input),
    startupContext: sessionStartOutput,
    refreshContext: promptSubmitOutput,
  },
  mcpEntry,
  mcpConfiguration({ command, args, env }) {
    return {
      file: ".codex/config.toml",
      contents: [
        "[mcp_servers.ctxflow]",
        `command = ${JSON.stringify(command)}`,
        `args = ${JSON.stringify(args)}`,
        "[mcp_servers.ctxflow.env]",
        `CTXFLOW_DATA_DIR = ${JSON.stringify(env.CTXFLOW_DATA_DIR)}`,
      ].join("\n"),
    };
  },
  inspect(projectRoot, options) {
    const configuration = readProjectConfiguration(
      projectRoot,
      [".codex", "config.toml"],
      (content) => {
        const { mcp_servers: servers } = parse(content);
        if (servers === undefined) return "missing";
        if (
          servers === null ||
          typeof servers !== "object" ||
          Array.isArray(servers)
        )
          return "invalid";
        return serverConfiguration(
          Object.hasOwn(servers, "ctxflow")
            ? Reflect.get(servers, "ctxflow")
            : undefined,
        );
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
