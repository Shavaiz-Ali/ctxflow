import { randomUUID } from "node:crypto";
import {
  branchSelectorSchema,
  type ContextEntry,
  type ContextSnapshot,
  captureInputSchema,
  commitReachability,
  type Handoff,
  handoffOptionsSchema,
  id,
  now,
  recordVersion,
  resumeOptionsSchema,
  type snapshotDetailsSchema,
  snapshotOptionsSchema,
  statIfPresent,
} from "@ctxflow/core";
import {
  type Branch,
  databaseFile,
  openStorage,
  type Repositories,
} from "@ctxflow/storage";
import { createEvent } from "@ctxflow/sync";
import { z } from "zod";
import { BranchContext, selectBranch } from "./branch.js";
import {
  ContextError,
  type ProjectLocation,
  resolveProject,
} from "./project.js";
import { type RetrievalInput, retrieveContext } from "./retrieval.js";

type Workspace = Pick<ProjectLocation, "id" | "workingPath">;
type Details = z.output<typeof snapshotDetailsSchema>;
const maxEntries = 32;
const selectionSchema = z.strictObject({
  branch: branchSelectorSchema.optional(),
  sessionId: id.optional(),
  limit: z.number().int().min(1).max(50).default(20),
  offset: z.number().int().min(0).default(0),
});

function summarize(entries: ContextEntry[]) {
  const records = entries.map((entry) => {
    // Preserve full text in SQLite. These excerpts keep two sets of context
    // (current branch and a handoff) small enough for routine MCP retrieval.
    const { content, sourceReference, ...record } = entry;
    return {
      ...record,
      content: content.slice(0, 900),
      sourceReference: sourceReference?.slice(0, 300) ?? null,
      truncated: content.length > 900 || (sourceReference?.length ?? 0) > 300,
    };
  });
  return {
    decisions: records.filter(({ category }) => category === "decision"),
    constraints: records.filter(({ category }) => category === "constraint"),
    pendingTasks: records.filter(
      ({ category, taskState }) =>
        category === "task" && taskState === "pending",
    ),
    completedTasks: records.filter(
      ({ category, taskState }) =>
        category === "task" && taskState === "completed",
    ),
    unclassifiedTasks: records.filter(
      ({ category, taskState }) => category === "task" && taskState === null,
    ),
    progress: records.filter(({ category }) => category === "progress"),
    issues: records.filter(({ category }) => category === "issue"),
    fileChanges: records.filter(({ category }) => category === "file_change"),
    handoffNotes: records.filter(({ category }) => category === "handoff_note"),
  };
}

function branchForWrite(
  tx: Repositories,
  project: ProjectLocation,
  selector?: string,
): Branch | null {
  const ref = project.git?.headRef;
  const current = selectBranch(project, tx);
  if (selector) {
    // A live ref with no capture history can have an empty first snapshot.
    const requested = selector.startsWith("refs/heads/")
      ? selector
      : `refs/heads/${selector}`;
    if (project.git?.refs.has(requested)) {
      return tx.git.observeBranch(
        project.id,
        requested,
        project.git.refs.get(requested) ?? null,
        now(),
      );
    }
    if (!current && ref === requested)
      return tx.git.observeBranch(project.id, requested, null, now());
    return selectBranch(project, tx, selector);
  }
  if (current || !ref?.startsWith("refs/heads/")) return current;
  return tx.git.observeBranch(
    project.id,
    ref,
    project.git?.commit ?? null,
    now(),
  );
}

function evidence(
  tx: Repositories,
  project: ProjectLocation,
  branch: Branch | null,
) {
  const branchId = branch?.id ?? null;
  const commitSha = branch
    ? project.git?.headRef === branch.ref
      ? project.git.commit
      : (project.git?.refs.get(branch.ref) ?? branch.commit)
    : null;
  const rows = tx.entries.list(project.id, {
    branchId,
    includeShared: !!project.git,
    limit: maxEntries + 1,
    offset: 0,
  });
  const scopes = branch ? [branch.id, null] : [null];
  const recent = scopes.map((scope) => ({
    branchId: scope,
    events: tx.events.history(
      project.id,
      scope,
      undefined,
      200,
      0,
      scope === null && !!project.git,
    ),
  }));
  const activity = recent
    .flatMap(({ events }) => events)
    .filter(({ event }) => event.eventType === "context.created")
    .sort((first, second) => second.sequence - first.sequence);
  let lastActiveAgent: string | null = null;
  for (const { event } of activity) {
    if (event.eventType !== "context.created") continue;
    lastActiveAgent = event.sessionId
      ? (tx.sessions.get(project.id, event.sessionId)?.providerId ?? null)
      : (tx.entries.get(project.id, event.payload.contextEntryId)?.capture
          ?.provider ?? null);
    if (lastActiveAgent) break;
  }
  const details: Details = {
    branchId,
    branchName: branch?.name ?? null,
    commitSha,
    eventRanges: recent.flatMap(({ branchId, events }) => {
      const first = events.at(-1);
      const last = events[0];
      return first && last
        ? [{ branchId, first: first.sequence, last: last.sequence }]
        : [];
    }),
    lastActivityAt: activity[0]?.event.timestamp ?? null,
    lastActiveAgent,
    moreEntries: rows.length > maxEntries,
  };
  return { details, entries: rows.slice(0, maxEntries) };
}

function storeSnapshot(
  tx: Repositories,
  project: ProjectLocation,
  branch: Branch | null,
) {
  const { entries, details } = evidence(tx, project, branch);
  const snapshot: ContextSnapshot = {
    id: randomUUID(),
    projectId: project.id,
    createdAt: now(),
    schemaVersion: recordVersion,
    contextEntryIds: entries.map(({ id }) => id),
    details,
  };
  tx.snapshots.insert(snapshot);
  tx.events.append(
    createEvent({
      projectId: project.id,
      branchId: details.branchId,
      branchNameAtEvent: details.branchName,
      commitShaAtEvent: details.commitSha,
      scope: branch ? "branch" : "project",
      sessionId: null,
      eventType: "snapshot.created",
      payload: { snapshotId: snapshot.id },
    }),
  );
  return { snapshot, context: summarize(entries) };
}

function readSnapshot(tx: Repositories, projectId: string, snapshotId: string) {
  const snapshot = tx.snapshots.get(projectId, snapshotId);
  if (!snapshot)
    throw new ContextError("Snapshot was not found in this project.");
  const entries = snapshot.contextEntryIds
    .slice(0, maxEntries)
    .flatMap((entryId) => {
      const entry = tx.entries.get(projectId, entryId);
      return entry ? [entry] : [];
    });
  return {
    snapshot,
    context: summarize(entries),
    moreEntries:
      snapshot.contextEntryIds.length > maxEntries ||
      !!snapshot.details?.moreEntries,
  };
}

function handoffView(
  tx: Repositories,
  project: ProjectLocation,
  handoff: Handoff,
) {
  const snapshot = readSnapshot(tx, project.id, handoff.snapshotId);
  const source = snapshot.snapshot.details;
  const actualBranch = selectBranch(project, tx);
  const current = project.git?.headRef?.slice(11) ?? null;
  const branchMatch =
    !source?.branchId || !current
      ? "unknown"
      : actualBranch?.id === source.branchId
        ? "same"
        : actualBranch || current !== source.branchName
          ? "different"
          : "unknown";
  return {
    handoff,
    ...snapshot,
    provenance: {
      sourceBranch: source?.branchName ?? null,
      currentBranch: current,
      branchMatch,
      sourceCommit: source?.commitSha ?? null,
      currentCommit: project.git?.commit ?? null,
      reachability: commitReachability(project.git, source?.commitSha ?? null),
      workingTreeVerification: "unverified" as const,
    },
  };
}

export class ContextWorkflow {
  constructor(
    private readonly directory: string,
    private readonly dataDirectory: string,
    private readonly expected?: Workspace,
    private readonly sourceProvider?: string,
  ) {}

  private use<T>(
    mode: "read" | "write",
    work: (tx: Repositories, project: ProjectLocation) => T,
  ): T {
    if (!statIfPresent(databaseFile(this.dataDirectory)))
      throw new ContextError("Run ctxflow init in this project first.");
    const store = openStorage(this.dataDirectory, mode);
    try {
      const project = resolveProject(this.directory, this.dataDirectory, store);
      return store.transaction((tx) => {
        if (
          this.expected &&
          (this.expected.id !== project.id ||
            this.expected.workingPath !== project.workingPath)
        ) {
          throw new ContextError(
            "The configured project changed. Restart the MCP server.",
          );
        }
        if (
          !tx.projects.get(project.id) ||
          (mode === "write" &&
            project.git &&
            tx.git.projectForCommonDir(project.git.commonDir) !== project.id)
        ) {
          throw new ContextError("Run ctxflow init in this project first.");
        }
        return work(tx, project);
      });
    } finally {
      store.close();
    }
  }

  capture(
    request: z.input<typeof captureInputSchema>,
    defaultSource: "manual" | "mcp" = "manual",
  ) {
    const input = captureInputSchema.parse(request);
    if (
      this.sourceProvider &&
      input.source &&
      input.source !== this.sourceProvider
    ) {
      throw new ContextError(
        "The source does not match the configured MCP provider.",
      );
    }
    const source = input.source ?? this.sourceProvider;
    if (!statIfPresent(databaseFile(this.dataDirectory)))
      throw new ContextError("Run ctxflow init in this project first.");
    const store = openStorage(this.dataDirectory);
    try {
      // BranchContext resolves and validates the checkout before taking the
      // write lock. Keep Git subprocesses outside the SQLite transaction.
      return new BranchContext(
        store,
        this.dataDirectory,
        this.expected,
      ).capture(
        this.directory,
        { ...input, ...(source ? { source } : {}) },
        defaultSource,
      );
    } finally {
      store.close();
    }
  }

  retrieve(input: RetrievalInput = {}, sessionId?: string) {
    return this.use("read", (tx, project) =>
      retrieveContext(tx, project, input, sessionId, this.sourceProvider),
    );
  }

  snapshot(request: z.input<typeof snapshotOptionsSchema> = {}) {
    const { branch } = snapshotOptionsSchema.parse(request);
    return this.use("write", (tx, project) =>
      storeSnapshot(tx, project, branchForWrite(tx, project, branch)),
    );
  }

  getSnapshot(snapshotId: string) {
    return this.use("read", (tx, project) =>
      readSnapshot(tx, project.id, id.parse(snapshotId)),
    );
  }

  handoff(request: z.input<typeof handoffOptionsSchema> = {}) {
    const {
      branch: selector,
      sessionId,
      targetProvider,
    } = handoffOptionsSchema.parse(request);
    return this.use("write", (tx, project) => {
      const branch = branchForWrite(tx, project, selector);
      const session = sessionId
        ? tx.sessions.get(project.id, sessionId)
        : undefined;
      if (
        sessionId &&
        (!session ||
          (this.sourceProvider && session.providerId !== this.sourceProvider))
      )
        throw new ContextError(
          "Source session was not found for this project and provider.",
        );
      const { snapshot, context } = storeSnapshot(tx, project, branch);
      const handoff: Handoff = {
        id: randomUUID(),
        projectId: project.id,
        sourceSessionId: session?.id ?? null,
        destinationSessionId: null,
        snapshotId: snapshot.id,
        createdAt: snapshot.createdAt,
        status: "pending",
        details: {
          branchId: branch?.id ?? null,
          sourceProvider: session?.providerId ?? this.sourceProvider ?? null,
          targetProvider: targetProvider ?? null,
        },
      };
      tx.handoffs.insert(handoff);
      tx.events.append(
        createEvent({
          projectId: project.id,
          branchId: branch?.id ?? null,
          branchNameAtEvent: branch?.name ?? null,
          commitShaAtEvent: snapshot.details?.commitSha ?? null,
          scope: branch ? "branch" : "project",
          sessionId: handoff.sourceSessionId,
          eventType: "handoff.created",
          payload: { handoffId: handoff.id },
        }),
      );
      return { handoff, snapshot, context };
    });
  }

  listHandoffs(request: z.input<typeof selectionSchema> = {}) {
    const {
      branch: selector,
      sessionId,
      limit,
      offset,
    } = selectionSchema.parse(request);
    return this.use("read", (tx, project) =>
      tx.handoffs.list(project.id, {
        ...(selector
          ? { branchId: selectBranch(project, tx, selector)?.id ?? null }
          : {}),
        ...(sessionId ? { sessionId } : {}),
        limit,
        offset,
      }),
    );
  }

  getHandoff(handoffId: string) {
    return this.use("read", (tx, project) => {
      const handoff = tx.handoffs.get(project.id, id.parse(handoffId));
      if (!handoff)
        throw new ContextError("Handoff was not found in this project.");
      return handoffView(tx, project, handoff);
    });
  }

  resume(request: z.input<typeof resumeOptionsSchema> = {}) {
    const { branch: selector, handoffId } = resumeOptionsSchema.parse(request);
    if (selector && handoffId)
      throw new ContextError("Select a branch or a handoff ID.");
    return this.use("read", (tx, project) => {
      const explicit = handoffId
        ? tx.handoffs.get(project.id, handoffId)
        : undefined;
      if (handoffId && !explicit)
        throw new ContextError("Handoff was not found in this project.");
      const branch = explicit
        ? (tx.git
            .branches(project.id)
            .find(({ id }) => id === explicit.details?.branchId) ?? null)
        : selectBranch(project, tx, selector);
      const { details, entries } = evidence(tx, project, branch);
      const latest =
        explicit ??
        tx.handoffs.list(project.id, {
          branchId: branch?.id ?? null,
          limit: 1,
          scopedOnly: true,
        })[0];
      const checkpoint = branch
        ? tx.git.checkpoint(project.id, branch.id)
        : undefined;
      return {
        project: { id: project.id, name: project.name },
        currentBranch: project.git?.headRef?.slice(11) ?? null,
        selectedBranch: branch?.name ?? null,
        currentCommit: project.git?.commit ?? null,
        branchMismatch:
          !!branch &&
          !!project.git &&
          selectBranch(project, tx)?.id !== branch.id,
        details,
        checkpoint: checkpoint ?? null,
        context: summarize(entries),
        handoff: latest ? handoffView(tx, project, latest) : null,
      };
    });
  }
}
