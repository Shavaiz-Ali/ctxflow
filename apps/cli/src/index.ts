import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import {
  liveSessionList,
  type ProjectLocation,
  projectStatus,
  resolveProject,
  withProjectStorage,
} from "@ctxflow/context-engine";
import { dataDirectory, statIfPresent } from "@ctxflow/core";
import {
  daemonHealth,
  nativeBinary,
  nativeHealth,
  nativeRequest,
  packagedNativeBinary,
  runNative,
  startDaemon,
  stopDaemon,
} from "@ctxflow/daemon";

import { Command, CommanderError, Option } from "commander";
import { registerContextCommands } from "./context.js";
import { diagnosticReport, printDoctor } from "./diagnostics.js";
import {
  initializeAndDescribe,
  integrationState,
  registerIntegrationCommands,
} from "./integrations.js";
import { registerLiveCommands } from "./live.js";
import { adapters, findAdapter, providerChoices } from "./providers.js";
import { registerWorkflowCommands } from "./workflow.js";

const safeLine = (value: string) =>
  stripVTControlCharacters(value).replace(/[\p{Cc}]/gu, " ");

function automationDiagnostics(project: ProjectLocation, directory: string) {
  try {
    return withProjectStorage(directory, (store) => {
      if (!store.projects.get(project.id)) return;
      const sessions = liveSessionList(store, project.id);
      return {
        capture: store.hooks.settings(project.id).enabled,
        integrations: integrationState({ project, directory, store }).providers,
        paused: store.live.settings(project.id).paused,
        pending: sessions
          .filter((s) => s.state === "active" || s.state === "idle")
          .reduce((total, s) => total + s.pending, 0),
        lastActivity: sessions[0]?.seenAt ?? null,
      };
    });
  } catch {
    return undefined;
  }
}

function printAutomation(project: ProjectLocation, directory: string) {
  const state = automationDiagnostics(project, directory);
  if (state)
    console.log(
      `Capture: ${state.capture ? "enabled" : "disabled"} | Refresh: ${state.paused ? "paused" : "available"} | Pending: ${state.pending} | Last activity: ${state.lastActivity ?? "none"}`,
    );
  try {
    const packaged = packagedNativeBinary();
    const binary = packaged ?? nativeBinary();
    console.log(
      `Native binary: available at ${safeLine(binary)} (${packaged ? "default" : "opt-in build"})`,
    );
  } catch (error) {
    console.log(
      `Native binary: ${error instanceof Error ? safeLine(error.message) : "unavailable"}`,
    );
  }
  return state;
}

export function createCli(version: string): Command {
  const program = new Command()
    .name("ctxflow")
    .description("Your context. Every agent.")
    .version(version);
  registerContextCommands(program);
  registerWorkflowCommands(program);
  registerIntegrationCommands(program);
  registerLiveCommands(program);
  program
    .command("agent")
    .description("Configure a supported MCP host")
    .command("config <provider>")
    .description("Print project MCP configuration, including for T3 Code")
    .option("--json", "Print the filename and contents as JSON")
    .action((provider: string, options: { json?: boolean }) => {
      const adapter = findAdapter(provider);
      if (!adapter && provider !== "t3code")
        throw new Error(`Choose ${providerChoices}, or t3code.`);
      const directory = dataDirectory();
      const project = resolveProject(process.cwd(), directory);
      if (!projectStatus(project, directory).registered)
        throw new Error("Run ctxflow init in this project first.");
      const server = fileURLToPath(
        new URL("../../../packages/mcp-server/dist/bin.js", import.meta.url),
      );
      if (!statIfPresent(server)?.isFile())
        throw new Error("Build the MCP server with pnpm build.");
      const launch = {
        command: process.execPath,
        args: [
          server,
          "--project",
          project.workingPath,
          "--provider",
          provider,
        ],
        env: { CTXFLOW_DATA_DIR: directory },
      };
      const configuration = adapter?.mcpConfiguration(launch) ?? {
        file: "T3 Code project MCP settings",
        contents: JSON.stringify({ mcpServers: { ctxflow: launch } }, null, 2),
      };
      if (options.json) console.log(JSON.stringify(configuration));
      else {
        console.log(
          `Merge this configuration into ${configuration.file} for the current project.`,
        );
        console.log(configuration.contents);
      }
    });
  const daemonCommand = program
    .command("daemon")
    .description("Manage the local daemon");
  daemonCommand
    .command("start")
    .description("Run the local daemon in the foreground")
    .option("--native", "Require the Rust daemon")
    .addOption(
      new Option("--node", "Use the Node compatibility daemon").conflicts([
        "native",
        "watchWorktree",
      ]),
    )
    .option(
      "--watch-worktree <path>",
      "Observe HEAD changes in a registered worktree",
    )
    .action(
      async ({
        native,
        node,
        watchWorktree,
      }: {
        native?: boolean;
        node?: boolean;
        watchWorktree?: string;
      }) => {
        const directory = dataDirectory();
        if (native || watchWorktree) return runNative(directory, watchWorktree);
        // Automatic selection is limited to the verified platform package.
        // Source checkouts and Node-only archives keep the compatibility path.
        const packaged = node ? undefined : packagedNativeBinary();
        if (packaged) return runNative(directory, undefined, packaged);
        const daemon = await startDaemon(directory);
        const stop = () => {
          void daemon.stop().catch(() => {
            process.exitCode = 1;
          });
        };
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
        try {
          console.log("CtxFlow Node compatibility daemon is listening.");
          await daemon.closed;
        } finally {
          process.off("SIGINT", stop);
          process.off("SIGTERM", stop);
        }
      },
    );
  daemonCommand
    .command("stop")
    .description("Shut down the local daemon")
    .option("--native", "Stop the Rust daemon")
    .addOption(
      new Option("--node", "Stop the Node compatibility daemon").conflicts(
        "native",
      ),
    )
    .action(async ({ native, node }: { native?: boolean; node?: boolean }) => {
      const directory = dataDirectory();
      const runningNative =
        !node &&
        (native || (await nativeHealth(directory).catch(() => undefined)));
      if (runningNative) await nativeRequest(directory, { method: "shutdown" });
      else await stopDaemon(directory);
    });
  program
    .command("init")
    .description("Initialize CtxFlow for the current project")
    .action(() => {
      initializeAndDescribe();
    });

  program
    .command("status")
    .description("Show the local project and integrations")
    .option("--json", "Print local project status as JSON")
    .action(async ({ json }: { json?: boolean }) => {
      const project = resolveProject(process.cwd(), dataDirectory());
      const status = projectStatus(project, dataDirectory());
      const native = await nativeHealth(status.dataDirectory).catch(
        () => undefined,
      );
      const daemon = native ?? (await daemonHealth(status.dataDirectory));
      if (json) {
        const automation = automationDiagnostics(project, status.dataDirectory);
        console.log(
          JSON.stringify({
            project: status.project,
            registered: status.registered,
            configuration: status.configuration,
            database: { ...status.database, directory: status.dataDirectory },
            runtime: native ? "rust" : daemon ? "node" : "offline",
            capture: automation?.capture ?? null,
            refreshPaused: automation?.paused ?? null,
            pending: automation?.pending ?? null,
          }),
        );
        return;
      }
      console.log(
        `Project: ${safeLine(project.name)}\nRoot: ${safeLine(project.rootPath)}\nID: ${project.id}`,
      );
      console.log(
        `Registered: ${yesNo(status.registered)}\nConfiguration: ${status.configuration}`,
      );
      console.log(
        `Data directory: ${safeLine(status.dataDirectory)}\nDatabase: ${status.database.state}${status.database.cause ? ` (${status.database.cause})` : ""}${status.database.schemaVersion ? ` (schema ${status.database.schemaVersion})` : ""}`,
      );
      console.log(
        `Daemon: ${daemon ? `running (${native ? "Rust" : "Node compatibility"}, PID ${daemon.pid})` : "not responding"}`,
      );
      console.log(
        `Worktree: ${safeLine(project.workingPath)}\nBranch: ${safeLine(status.project.branch ?? "unattached")}`,
      );
      const automation = printAutomation(project, status.dataDirectory);
      console.log("Integrations:");
      for (const adapter of adapters) {
        const info = adapter.inspect(project.workingPath);
        console.log(
          `  ${info.provider.displayName}: installed ${yesNo(info.installed)}, detected ${yesNo(info.detected)}, MCP configuration ${info.configuration}, managed installation ${yesNo(automation?.integrations.some((item) => item.provider === info.provider.id && item.status === "connected") ?? false)} (${automation?.integrations.find((item) => item.provider === info.provider.id)?.cause ?? "see integrations"}), host connection unverified`,
        );
      }
    });

  program
    .command("doctor")
    .description("Check local requirements and configuration")
    .option("--json", "Print machine-readable diagnostics")
    .option("--report", "Print a redacted report suitable for sharing")
    .action(async ({ json, report }: { json?: boolean; report?: boolean }) => {
      const result = await diagnosticReport(version);
      if (json || report) console.log(JSON.stringify(result, null, 2));
      else printDoctor(result);
      if (!result.ok) process.exitCode = 1;
    });
  return program;
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

export async function runCli(
  version: string,
  argv = process.argv,
): Promise<void> {
  try {
    await createCli(version).exitOverride().parseAsync(argv);
  } catch (error) {
    if (error instanceof CommanderError) {
      process.exitCode = error.exitCode;
      return;
    }
    console.error(
      `CtxFlow: ${error instanceof Error ? safeLine(error.message) : "The command failed."}`,
    );
    process.exitCode = 1;
  }
}
