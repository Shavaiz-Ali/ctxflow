import { randomUUID } from "node:crypto";
import {
  type Attribution,
  agentSessionSchema,
  captureInputSchema,
  id,
  now,
} from "@ctxflow/core";
import type { Branch, Repositories, Storage } from "@ctxflow/storage";
import { createEvent } from "@ctxflow/sync";
import type { z } from "zod";
import { ContextEngine } from "./engine.js";
import {
  ContextError,
  type ProjectLocation,
  resolveProject,
} from "./project.js";

export function selectBranch(
  project: ProjectLocation,
  store: Repositories,
  selector?: string,
): Branch | null {
  const branches = store.git.branches(project.id);
  if (selector !== undefined) {
    const named = branches.filter((branch) => branch.name === selector);
    const exact =
      branches.find((branch) => branch.id === selector) ??
      named.find(
        (branch) =>
          branch.status === "active" && project.git?.refs.has(branch.ref),
      );
    if (exact) return exact;
    if (named.length === 1) return named[0] ?? null;
    if (named.length > 1)
      throw new ContextError(
        "Several tracked branches have that name. Select one by ID from ctxflow branches.",
      );
    throw new ContextError(
      "Branch is not tracked. Run ctxflow branches to see recorded history.",
    );
  }
  const ref = project.git?.headRef;
  return (
    branches.find(
      (branch) => branch.status === "active" && branch.ref === ref,
    ) ?? null
  );
}

function evidence(store: Repositories, projectId: string, branchId: string) {
  const events = store.events.history(projectId, branchId, undefined, 200);
  const entries = store.entries.list(projectId, {
    branchId,
    limit: 200,
    offset: 0,
  });
  return { events, entries };
}

export function branchOverview(store: Repositories, project: ProjectLocation) {
  return store.git.branches(project.id).map((branch) => {
    const checkpoint = store.git.checkpoint(project.id, branch.id);
    const latest = store.events.history(project.id, branch.id, undefined, 1)[0];
    const sessions = store.sessions.list(project.id, branch.id);
    const exists =
      project.git?.refs.has(branch.ref) || project.git?.headRef === branch.ref;
    return {
      ...branch,
      status:
        branch.status === "archived" || (project.git && !exists)
          ? "archived"
          : "active",
      current:
        branch.status === "active" && project.git?.headRef === branch.ref,
      recordedSessions: sessions.length,
      lastActivityAt: latest?.event.timestamp ?? null,
      latestCheckpoint: checkpoint
        ? {
            id: checkpoint.id,
            createdAt: checkpoint.createdAt,
            commit: checkpoint.commit,
          }
        : null,
    };
  });
}

export function inspectBranch(
  store: Repositories,
  project: ProjectLocation,
  branch: Branch | null,
  options: { sessionId?: string; limit: number; offset: number },
) {
  const branchId = branch?.id ?? null;
  const selection = id.safeParse(options.sessionId);
  if (options.sessionId !== undefined && !selection.success)
    throw new ContextError("Use a valid session UUID.");
  const sessionId = selection.data;
  if (sessionId && !store.sessions.get(project.id, sessionId))
    throw new ContextError("Session was not found in this project.");
  const sharedOnly = !!project.git && !branch && !sessionId;
  const events = sharedOnly
    ? []
    : store.events.history(
        project.id,
        branchId,
        sessionId || undefined,
        options.limit,
        options.offset,
      );
  const sessions = sharedOnly ? [] : store.sessions.list(project.id, branchId);
  const latest = (
    sharedOnly ? [] : store.events.history(project.id, branchId, sessionId, 1)
  )[0]?.event;
  const lastSession = sessionId
    ? store.sessions.get(project.id, sessionId)
    : latest?.sessionId
      ? store.sessions.get(project.id, latest.sessionId)
      : sessions[0];
  const checkpoint = branch
    ? (store.git.checkpoint(project.id, branch.id) ?? null)
    : null;
  const filters = {
    branchId,
    includeShared: !!project.git && !sessionId,
    limit: options.limit,
    offset: options.offset,
  };
  const entries = store.entries.list(project.id, {
    ...filters,
    ...(sessionId ? { sessionId } : {}),
  });
  // Checkpoint evidence keeps its original entry IDs. Inspection applies the
  // same branch filter to live entries even when the selected session switched.
  const relevant =
    checkpoint && !sessionId
      ? checkpoint.evidence.flatMap((entryId) => {
          const entry = store.entries.get(project.id, entryId);
          return entry?.branchId === branchId ? [entry] : [];
        })
      : entries;
  return {
    branch,
    checkpoint,
    entries,
    recentActivity: events,
    recordedSessions: sessions.length,
    latestSession: lastSession ?? null,
    lastActiveAgent: lastSession?.providerId ?? null,
    lastActivityAt: latest?.timestamp ?? null,
    sessionSpansBranches: sessionId
      ? store.events
          .sessionBranches(project.id, sessionId)
          .some((value) => value !== branchId)
      : false,
    evidenceSources: {
      entries: "reported",
      commit: checkpoint?.commit ? "observed_git_head" : null,
      verification: null,
    },
    decisions: relevant.filter((entry) => entry.category === "decision"),
    issues: relevant.filter((entry) => entry.category === "issue"),
    completed: relevant.filter(
      (entry) => entry.category === "task" && entry.taskState === "completed",
    ),
    pending: relevant.filter(
      (entry) => entry.category === "task" && entry.taskState === "pending",
    ),
  };
}

type CaptureInput = z.input<typeof captureInputSchema>;

/** Explicit capture entry point for future documented agent integrations. */
export class BranchContext {
  constructor(
    private readonly storage: Storage,
    private readonly dataDirectory: string,
    private readonly expected?: Pick<ProjectLocation, "id" | "workingPath">,
  ) {}

  private inCheckout<T>(
    directory: string,
    work: (
      tx: Repositories,
      projectId: string,
      at: Attribution,
      time: string,
      project: ProjectLocation,
    ) => T,
  ): T {
    const project = resolveProject(directory, this.dataDirectory, this.storage);
    return this.storage.transaction((tx) => {
      if (
        this.expected &&
        (project.id !== this.expected.id ||
          project.workingPath !== this.expected.workingPath)
      ) {
        throw new ContextError(
          "The configured project changed. Restart the MCP server.",
        );
      }
      if (!tx.projects.get(project.id))
        throw new ContextError(
          "Run ctxflow init in this project before recording context.",
        );
      const time = now();
      if (
        project.git &&
        tx.git.projectForCommonDir(project.git.commonDir) !== project.id
      ) {
        throw new ContextError(
          "Run ctxflow init to associate this Git repository before recording context.",
        );
      }
      const state =
        project.git && tx.git.observe(project.id, project.git, time);
      const at: Attribution = {
        branchId: state ? (state.branch?.id ?? null) : null,
        worktreeId: state ? state.worktree.id : null,
        branchNameAtEvent: state ? (state.branch?.name ?? null) : null,
        commitShaAtEvent: project.git?.commit ?? null,
        scope: state?.branch ? "branch" : "project",
      };
      return work(tx, project.id, at, time, project);
    });
  }

  startSession(
    directory: string,
    providerId: string,
    externalSessionId: string | null = null,
  ) {
    return this.inCheckout(directory, (tx, projectId, at, time) => {
      const session = agentSessionSchema.parse({
        id: randomUUID(),
        projectId,
        providerId,
        externalSessionId,
        startedAt: time,
        endedAt: null,
        status: "active",
        startingBranchId: at.branchId,
        worktreeId: at.worktreeId,
        lastActivityAt: time,
      });
      tx.sessions.insert(session);
      tx.events.append(
        createEvent({
          ...at,
          scope: "session",
          projectId,
          sessionId: session.id,
          eventType: "session.started",
          payload: { sessionId: session.id },
        }),
      );
      return session;
    });
  }

  endSession(directory: string, sessionId: string) {
    return this.inCheckout(directory, (tx, projectId, at, time) => {
      const session = tx.sessions.get(projectId, id.parse(sessionId));
      if (!session)
        throw new ContextError("Session was not found in this project.");
      if (session.status === "ended") return session;
      const ended = {
        ...session,
        status: "ended" as const,
        endedAt: time,
        lastActivityAt: time,
      };
      tx.sessions.update(ended);
      tx.events.append(
        createEvent({
          ...at,
          scope: "session",
          projectId,
          sessionId,
          eventType: "session.ended",
          payload: { sessionId },
        }),
      );
      return ended;
    });
  }

  capture(
    directory: string,
    request: CaptureInput,
    defaultSource: "manual" | "mcp" = "manual",
  ) {
    const {
      branch: selector,
      source,
      ...input
    } = captureInputSchema.parse(request);
    return this.inCheckout(
      directory,
      (tx, projectId, observed, time, project) => {
        let at = observed;
        let targetCommit = observed.commitShaAtEvent;
        if (selector) {
          const tracked = tx.git
            .branches(projectId)
            .find(({ id }) => id === selector);
          const ref =
            tracked?.ref ??
            (selector.startsWith("refs/heads/")
              ? selector
              : `refs/heads/${selector}`);
          const current = project.git?.headRef === ref;
          if (
            tracked?.status === "archived" ||
            (!current && !project.git?.refs.has(ref))
          ) {
            throw new ContextError(
              "Capture requires an existing local branch. Run ctxflow branches to see tracked history.",
            );
          }
          targetCommit = current
            ? observed.commitShaAtEvent
            : (project.git?.refs.get(ref) ?? null);
          const branch = tx.git.observeBranch(
            projectId,
            ref,
            targetCommit,
            time,
          );
          // Work recorded for another branch still came from this checkout.
          // An observed target ref is never recorded as the checkout commit.
          at = {
            ...observed,
            branchId: branch.id,
            branchNameAtEvent: branch.name,
            commitShaAtEvent: current ? observed.commitShaAtEvent : null,
            scope: "branch",
          };
        }
        const session = input.sessionId
          ? tx.sessions.get(projectId, input.sessionId)
          : undefined;
        if (input.sessionId && session?.status !== "active")
          throw new ContextError(
            "Capture requires an active session in this project.",
          );
        if (session && source && source !== session.providerId)
          throw new ContextError(
            "The source does not match the session provider.",
          );
        const scope = input.scope ?? (session ? "session" : at.scope);
        if (selector && scope === "project")
          throw new ContextError(
            "A branch override requires branch or session scope.",
          );
        if (project.git && !at.branchId && !input.scope && !session) {
          throw new ContextError(
            "Detached HEAD requires an explicit project scope or an active session.",
          );
        }
        if (scope === "branch" && !at.branchId)
          throw new ContextError(
            "Branch-scoped context requires an attached Git branch.",
          );
        if (scope === "session" && !session)
          throw new ContextError(
            "Session-scoped context requires a session ID.",
          );
        if (input.taskState && input.category !== "task")
          throw new ContextError(
            "Task status is only supported on task entries.",
          );
        const metadata = scope === "project" ? { ...at, branchId: null } : at;
        const result = new ContextEngine(this.storage).ingest({
          ...input,
          ...metadata,
          capture: {
            source: source ?? session?.providerId ?? defaultSource,
            provider:
              session?.providerId ??
              (source && source !== "manual" && source !== "mcp"
                ? source
                : null),
            observedBranch: observed.branchNameAtEvent,
            observedCommit: observed.commitShaAtEvent,
            branchOverride: !!selector && at.branchId !== observed.branchId,
            verification: "reported",
          },
          projectId,
          scope,
        });
        if (result.duplicate) return result;
        if (session) tx.sessions.update({ ...session, lastActivityAt: time });
        if (metadata.branchId) {
          const { events, entries } = evidence(
            tx,
            projectId,
            metadata.branchId,
          );
          const activeSession = events.find(({ event }) => event.sessionId)
            ?.event.sessionId;
          tx.git.insertCheckpoint({
            id: randomUUID(),
            projectId,
            branchId: metadata.branchId,
            createdAt: time,
            fromSequence: events.at(-1)?.sequence ?? 0,
            throughSequence: events[0]?.sequence ?? 0,
            lastActiveAgent: activeSession
              ? (tx.sessions.get(projectId, activeSession)?.providerId ?? null)
              : null,
            lastActivityAt: events[0]?.event.timestamp ?? null,
            commit: targetCommit,
            evidence: entries.map(({ id }) => id),
          });
        }
        return result;
      },
    );
  }
}
