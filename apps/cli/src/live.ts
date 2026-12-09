import { stripVTControlCharacters } from "node:util";
import {
  acknowledgeLiveDelivery,
  liveSessionList,
  liveWarnings,
  prepareLiveDelivery,
  requireLiveSession,
  selectBranch,
} from "@ctxflow/context-engine";
import { id, now } from "@ctxflow/core";
import { liveDaemonStatus, nativeHealth, watchContext } from "@ctxflow/daemon";
import type { Command } from "commander";
import { control } from "./integrations.js";

type Options = {
  json?: boolean;
  branch?: string;
  session?: string;
  after?: string;
  watch?: boolean;
  all?: boolean;
};
const show = (value: unknown, compact?: boolean) =>
  console.log(JSON.stringify(value, null, compact ? undefined : 2));
const line = (text: string) =>
  stripVTControlCharacters(text).replace(/[\p{Cc}\p{Cf}]/gu, " ");
function sessionId(options: Options) {
  const value = options.session ?? process.env.CTXFLOW_SESSION_ID;
  if (!value || !id.safeParse(value).success)
    throw new Error("Set --session to a session UUID from ctxflow sessions.");
  return value;
}

export function registerLiveCommands(program: Command) {
  program
    .command("sessions")
    .description("Inspect local agent session leases and cursor state")
    .option("--json")
    .action((options: Options) => {
      const { store, project } = control();
      try {
        const sessions = liveSessionList(store, project.id);
        if (options.json) show({ projectId: project.id, sessions }, true);
        else {
          console.log(
            `${line(project.name)} | ${sessions.length} observed sessions`,
          );
          if (!sessions.length)
            console.log(
              "Approve the managed hooks, enable capture, and open a fresh agent session.",
            );
          for (const session of sessions)
            console.log(
              `${session.sessionId} | ${session.provider} | ${line(session.branch ?? "detached/shared")} | ${line(session.worktree ?? "unavailable")} | ${session.state} | ${session.seenAt} | ${session.pending} pending | acknowledged ${session.lastAcknowledged}`,
            );
        }
      } finally {
        store.close();
      }
    });
  const sync = program
    .command("sync")
    .description("Inspect and manage live context delivery");
  sync
    .command("status")
    .option("--json")
    .action(async (options: Options) => {
      const { directory, store, project } = control();
      try {
        const [daemon, native] = await Promise.all([
          liveDaemonStatus(directory, project.id),
          nativeHealth(directory).catch(() => undefined),
        ]);
        const sessions = liveSessionList(store, project.id);
        show(
          {
            projectId: project.id,
            branch: selectBranch(project, store)?.name ?? null,
            ...store.live.settings(project.id),
            captureEnabled: store.hooks.settings(project.id).enabled,
            daemon: daemon ? "online" : "offline",
            runtime: native ? "rust" : daemon ? "node" : null,
            subscriptions: daemon?.subscriptions ?? 0,
            lastActivity: sessions[0]?.seenAt ?? null,
            lastDelivery:
              sessions
                .flatMap((session) => session.lastExposure ?? [])
                .sort()
                .at(-1) ?? null,
            sequence: store.live.position(project.id),
            pending: sessions
              .filter((s) => s.state === "active" || s.state === "idle")
              .reduce((n, s) => n + s.pending, 0),
            failed: sessions.reduce((n, s) => n + s.failedDeliveries, 0),
          },
          options.json,
        );
      } finally {
        store.close();
      }
    });

  for (const name of ["pause", "resume"] as const) {
    sync.command(name).action(() => {
      const { store, project } = control();
      try {
        store.transaction((tx) =>
          tx.live.configure(
            project.id,
            name === "pause",
            tx.live.settings(project.id).leaseSeconds,
          ),
        );
        console.log(
          name === "pause"
            ? "Automatic refresh paused."
            : "Automatic refresh resumed.",
        );
      } finally {
        store.close();
      }
    });
  }
  sync
    .command("lease <seconds>")
    .description("Set the project session lease duration")
    .action((value: string) => {
      const seconds = Number(value);
      if (!Number.isInteger(seconds) || seconds < 60 || seconds > 14400)
        throw new Error("Use a lease of 60 through 14400 seconds.");
      const { store, project } = control();
      try {
        store.transaction((tx) =>
          tx.live.configure(
            project.id,
            tx.live.settings(project.id).paused,
            seconds,
          ),
        );
        console.log(
          `Session lease set to ${seconds} seconds for new observations.`,
        );
      } finally {
        store.close();
      }
    });
  sync
    .command("events")
    .option("--session <id>")
    .option("--branch <name>")
    .option("--after <sequence>")
    .option("--watch", "Wait for one scoped notice page")
    .option("--json")
    .action(async (options: Options) => {
      const { directory, store, project } = control();
      try {
        const branchId =
          selectBranch(project, store, options.branch)?.id ?? null;
        const after =
          options.after === undefined ? undefined : Number(options.after);
        if (after !== undefined && (!Number.isSafeInteger(after) || after < 0))
          throw new Error("Use a nonnegative sequence number.");
        if (options.watch) {
          if (options.branch)
            throw new Error(
              "A live subscription follows the session's observed branch. Use --branch for an explicit history read.",
            );
          const session = sessionId(options);
          requireLiveSession(store, project.id, session);
          const live = liveSessionList(store, project.id).find(
            (item) => item.sessionId === session,
          );
          show(
            await watchContext(directory, {
              projectId: project.id,
              sessionId: session,
              after: after ?? live?.lastAcknowledged ?? 0,
            }),
            options.json,
          );
        } else {
          const session = options.session ? sessionId(options) : null;
          if (session) requireLiveSession(store, project.id, session);
          show(
            store.live.events(
              { projectId: project.id, branchId, sessionId: session },
              after ?? 0,
              50,
              false,
              after === undefined,
            ),
            options.json,
          );
        }
      } finally {
        store.close();
      }
    });

  sync
    .command("pull")
    .option("--session <id>")
    .option("--branch <name>")
    .option("--json")
    .action((options: Options) => {
      const { store, project } = control();
      try {
        const session = sessionId(options);
        requireLiveSession(store, project.id, session);
        const branchId =
          selectBranch(project, store, options.branch)?.id ?? null;
        show(
          prepareLiveDelivery(
            store,
            { projectId: project.id, branchId, sessionId: session },
            false,
          ) ?? { pending: false },
          options.json,
        );
      } finally {
        store.close();
      }
    });
  sync
    .command("ack <offer>")
    .option("--session <id>")
    .action((offer: string, options: Options) => {
      const { store, project } = control();
      try {
        const session = sessionId(options);
        requireLiveSession(store, project.id, session);
        if (
          !acknowledgeLiveDelivery(store, project.id, session, id.parse(offer))
        )
          throw new Error(
            "The delivery offer was already acknowledged or replaced.",
          );
        console.log("Delivery acknowledged.");
      } finally {
        store.close();
      }
    });

  sync
    .command("conflicts")
    .option("--branch <name>")
    .option("--all")
    .option("--json")
    .action((options: Options) => {
      const { store, project } = control();
      try {
        const branchId =
          selectBranch(project, store, options.branch)?.id ?? null;
        show(
          liveWarnings(
            store,
            { projectId: project.id, branchId, sessionId: null },
            options.all,
          ),
          options.json,
        );
      } finally {
        store.close();
      }
    });
  sync
    .command("dismiss <warning>")
    .option("--branch <name>")
    .action((warning: string, options: Options) => {
      const { store, project } = control();
      try {
        const branchId =
          selectBranch(project, store, options.branch)?.id ?? null;
        const selected = liveWarnings(
          store,
          { projectId: project.id, branchId, sessionId: null },
          true,
        ).some((item) => item.id === warning);
        if (!selected)
          throw new Error(
            "The warning is unavailable in this project and branch.",
          );
        store.transaction((tx) => tx.live.dismiss(project.id, warning, now()));
        console.log("Warning acknowledged. Evidence remains in history.");
      } finally {
        store.close();
      }
    });
}
