import { join } from "node:path";
import {
  type AgentAdapter,
  antigravityContext,
  decodeWorkspaceHook,
  inspectAgent,
  providerHookEvents,
  readProjectConfiguration,
  serverConfiguration,
} from "@ctxflow/core";
import { z } from "zod";

const config = z.object({
  mcpServers: z.record(z.string(), z.unknown()).optional(),
});
const mcpEntry = (contents: string) =>
  config.parse(JSON.parse(contents)).mcpServers?.ctxflow;

function shellCommand(values: string[]) {
  if (process.platform !== "win32")
    return values
      .map((value) => `'${value.replaceAll("'", "'\\''")}'`)
      .join(" ");

  // The Windows hosts can dispatch through cmd.exe or PowerShell. Keep the
  // outer command free of interpolated payloads and shell expansion characters.
  if (values.some((value) => /["%$`!\r\n]/u.test(value)))
    throw new Error(
      "The Windows hook path contains shell expansion characters. Use a different checkout or installation path.",
    );
  const invocation = values
    .map((value) => `'${value.replaceAll("'", "''")}'`)
    .join(" ");
  return `powershell.exe -NoProfile -NonInteractive -Command "& ${invocation}"`;
}

function workspaceAdapter(
  name: "cursor" | "antigravity",
  displayName: string,
  folder: string,
  file: string,
  executables: readonly string[],
): AgentAdapter {
  const provider = {
    id: name,
    displayName,
    capabilities: {
      mcp: true,
      lifecycleHooks: true,
      sessionCapture: true,
      liveSync: false,
    },
  };
  const startupContext =
    name === "cursor"
      ? (text: string) => ({ additional_context: text })
      : antigravityContext;
  return {
    provider,
    hook: {
      file: [folder, "hooks.json"],
      layout: name,
      events: providerHookEvents[name],
      toolMatcher: "",
      command(executable, args) {
        const command = shellCommand([executable, ...args]);
        return name === "cursor"
          ? { command }
          : { type: "command", command, timeout: 10 };
      },
      decode(input) {
        if (!input || typeof input !== "object") return null;
        const event = Reflect.get(
          input,
          name === "cursor" ? "hook_event_name" : "hookEventName",
        );
        return typeof event === "string"
          ? decodeWorkspaceHook(name, event, input)
          : null;
      },
      startupContext,
      refreshContext: startupContext,
    },
    mcpEntry,
    mcpConfiguration(launch) {
      return {
        file: `${folder}/${file}`,
        contents: JSON.stringify({ mcpServers: { ctxflow: launch } }, null, 2),
      };
    },
    inspect(projectRoot, options) {
      const configuration = readProjectConfiguration(
        projectRoot,
        [folder, file],
        (contents) => {
          const entry = mcpEntry(contents);
          if (
            name === "antigravity" &&
            entry &&
            typeof entry === "object" &&
            Reflect.get(entry, "disabled") === true
          )
            return "missing";
          return serverConfiguration(entry);
        },
      );
      const detections = executables.map((executable) =>
        inspectAgent(
          provider,
          projectRoot,
          configuration,
          options?.version === true,
          executable,
        ),
      );
      const detected = detections.find((status) => status.detected);
      const local = process.env.LOCALAPPDATA;
      if (!detected && process.platform === "win32" && local) {
        if (name === "antigravity") {
          const cli = inspectAgent(
            provider,
            projectRoot,
            configuration,
            options?.version === true,
            "agy",
            [join(local, "agy", "bin")],
          );
          if (cli.detected) return cli;
        }
        const exe = name === "cursor" ? "Cursor" : "Antigravity IDE";
        return inspectAgent(provider, projectRoot, configuration, false, exe, [
          join(local, "Programs", name === "cursor" ? "cursor" : exe),
        ]);
      }
      return (
        detected ??
        detections[0] ??
        inspectAgent(provider, projectRoot, configuration, false)
      );
    },
  };
}

export const cursorAdapter = workspaceAdapter(
  "cursor",
  "Cursor",
  ".cursor",
  "mcp.json",
  ["cursor-agent", "cursor"],
);
export const antigravityAdapter = workspaceAdapter(
  "antigravity",
  "Google Antigravity",
  ".agents",
  "mcp_config.json",
  ["agy", "antigravity-ide", "antigravity"],
);
