import { stripVTControlCharacters } from "node:util";
import {
  type ContextEntry,
  categorySchema,
  hasSensitiveValue,
  id,
  permittedPath,
} from "@ctxflow/core";
import type { Repositories } from "@ctxflow/storage";
import { z } from "zod";
import { selectBranch } from "./branch.js";
import { ContextError, type ProjectLocation } from "./project.js";

// Retrieval is an explicit read. Never accept a caller-selected project,
// branch or arbitrary session through the MCP input schema.
export const retrievalSchema = z.strictObject({
  query: z.string().max(512).optional(),
  files: z.array(z.string().min(1).max(240)).max(8).optional(),
  category: categorySchema.optional(),
  maxTokens: z.number().int().min(128).max(8192).default(2048),
  limit: z.number().int().min(1).max(50).default(12),
  explain: z.boolean().default(false),
});
export type RetrievalInput = z.input<typeof retrievalSchema>;
type Options = z.output<typeof retrievalSchema>;

const clean = (value: string) =>
  stripVTControlCharacters(value).replace(/[\p{Cc}\p{Cf}]/gu, " ");
const sensitive = (value: string) =>
  hasSensitiveValue(value) || hasSensitiveValue(clean(value));
const words = (value: string) =>
  new Set(value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const newer = (a: ContextEntry, b: ContextEntry) =>
  a.createdAt === b.createdAt
    ? a.id === b.id
      ? 0
      : a.id > b.id
        ? -1
        : 1
    : a.createdAt > b.createdAt
      ? -1
      : 1;

function candidates(
  tx: Repositories,
  project: ProjectLocation,
  options: Options,
  sessionId?: string,
  provider?: string,
) {
  const branchId = selectBranch(project, tx)?.id ?? null;
  const tree = project.git && tx.git.worktree(project.git.gitDir);
  const worktreeId = tree?.id ?? null;
  const session = sessionId && tx.sessions.get(project.id, sessionId);
  if (
    sessionId &&
    (!session ||
      session.worktreeId !== worktreeId ||
      (project.git && !tree) ||
      (provider && session.providerId !== provider))
  )
    throw new ContextError("Use a session from this checkout and provider.");

  // Like startup, reserve a page per category. Apply authorization in SQL
  // so even a flood of other sessions cannot crowd out eligible records.
  const rows: ContextEntry[] = [];
  for (const category of options.category
    ? [options.category]
    : categorySchema.options) {
    const page = { category, limit: 32, offset: 0 };
    rows.push(
      ...tx.entries.list(
        project.id,
        { ...page, branchId: null },
        { scope: "project" },
      ),
    );
    if (branchId)
      rows.push(
        ...tx.entries.list(
          project.id,
          { ...page, branchId },
          { scope: "branch" },
        ),
      );
    if (sessionId && (!project.git || branchId || !project.git.headRef))
      rows.push(
        ...tx.entries.list(
          project.id,
          { ...page, branchId, sessionId },
          {
            scope: "session",
            worktreeId,
            ...(project.git && !branchId
              ? { detachedCommit: project.git.commit }
              : {}),
          },
        ),
      );
  }
  return {
    worktreeId,
    rows: rows
      .filter(
        (e) =>
          ![e.content, e.sourceReference, e.capture?.source].some(
            (v) => v && sensitive(v),
          ),
      )
      .sort(newer),
  };
}

function origin(entry: ContextEntry) {
  return {
    id: entry.id,
    source: entry.capture?.source ?? "legacy",
    verification: entry.capture?.verification ?? "reported",
  };
}
type Group = {
  entry: ContextEntry;
  also: ReturnType<typeof origin>[];
  reference: string | null;
  replaces?: string;
  unresolvedReplacement?: boolean;
  conflict?: boolean;
  replaced?: boolean;
};

// Capture timestamps have millisecond resolution. Equal times are valid
// for an explicit link, but malformed cyclic references must never hide all evidence.
function wouldCycle(group: Group, prior: Group, byId: Map<string, Group>) {
  let cursor: Group | undefined = prior;
  const seen = new Set<Group>();
  while (cursor && !seen.has(cursor)) {
    if (cursor === group) return true;
    seen.add(cursor);
    const link: string | null = cursor.entry.sourceReference;
    cursor = link?.startsWith("supersedes:")
      ? byId.get(link.slice("supersedes:".length))
      : undefined;
  }
  return false;
}

// Only exact, same-scope evidence shares a slot. Do not normalize code,
// negation, case or whitespace. Source identities survive independently.
function activeEvidence(rows: ContextEntry[]) {
  const groups = new Map<string, Group>();
  const byId = new Map<string, Group>();
  for (const entry of rows) {
    const key = JSON.stringify([
      entry.scope,
      entry.branchId,
      entry.scope === "session" ? entry.sessionId : null,
      entry.category,
      entry.taskState,
      entry.sourceReference,
      entry.content,
      entry.capture?.verification,
    ]);
    let group = groups.get(key);
    if (group) group.also.push(origin(entry));
    else {
      group = { entry, also: [], reference: entry.sourceReference };
      groups.set(key, group);
    }
    byId.set(entry.id, group);
  }
  // Resolve pointers only inside the already-authorized set. An invalid,
  // forgotten or out-of-window target must not leak even its identifier.
  for (const group of groups.values()) {
    const { entry, reference } = group;
    if (!reference?.startsWith("supersedes:")) continue;
    group.reference = null;
    if (entry.category !== "decision") continue;
    const target = reference.slice("supersedes:".length);
    const prior = byId.get(target);
    if (
      prior &&
      prior !== group &&
      prior.entry.category === "decision" &&
      prior.entry.scope === entry.scope &&
      prior.entry.branchId === entry.branchId &&
      (entry.scope !== "session" ||
        prior.entry.sessionId === entry.sessionId) &&
      prior.entry.createdAt <= entry.createdAt &&
      !wouldCycle(group, prior, byId)
    ) {
      group.replaces = target;
      prior.replaced = true;
    } else group.unresolvedReplacement = true;
  }
  const active = [...groups.values()].filter((g) => !g.replaced);
  const references = new Map<string, Group>();
  for (const group of active) {
    const { entry, reference, replaces } = group;
    if (entry.category !== "decision" || (!reference && !replaces)) continue;
    const key = JSON.stringify([
      entry.scope,
      entry.branchId,
      reference,
      replaces,
    ]);
    const previous = references.get(key);
    if (previous && previous.entry.content !== entry.content) {
      group.conflict = true;
      previous.conflict = true;
    } else references.set(key, group);
  }
  return active;
}

const priority = {
  constraint: 27,
  decision: 25,
  task: 12,
  issue: 18,
  handoff_note: 16,
  progress: 6,
  file_change: 4,
};

function rank(
  groups: Group[],
  terms: Set<string>,
  files: string[],
  tree: string | null,
) {
  return groups
    .map((group, index) => {
      const { entry, reference } = group;
      const reasons: string[] = [entry.category];
      let score = priority[entry.category];
      function award(points: number, reason: string) {
        if (points) {
          score += points;
          reasons.push(reason);
        }
      }
      const ref = reference?.replaceAll("\\", "/") ?? "";
      if (terms.size) {
        const tokens = words(entry.content + " " + ref);
        const hits = [...terms].filter((term) => tokens.has(term)).length;
        award(
          Math.round((54 * hits) / terms.size),
          `query terms ${hits}/${terms.size}`,
        );
      }
      if (files.length) {
        const path = ref.replace(/:\d+(?::\d+)?$/, "").replace(/^\.\//, "");
        if (files.includes(path)) award(60, "source path");
        else if (
          files.some((file) =>
            entry.content.replaceAll("\\", "/").includes(file),
          )
        )
          award(32, "path in text");
      }
      if (entry.taskState === "pending") award(16, "pending");
      if (entry.taskState === "completed") award(-8, "completed");
      if (tree && entry.worktreeId === tree) award(3, "this worktree");
      if (entry.scope === "branch") award(2, "this branch");
      if (entry.scope === "session") award(4, "this session");
      award(Math.max(0, 6 - Math.floor(index / 4)), "recent");
      return { group, score, reasons };
    })
    .sort((a, b) => b.score - a.score || newer(a.group.entry, b.group.entry));
}

function evidence(item: ReturnType<typeof rank>[number], explain: boolean) {
  const { group, score, reasons } = item;
  const { entry, reference, also, conflict, replaces } = group;
  return {
    ...origin(entry),
    category: entry.category,
    scope: entry.scope ?? (entry.branchId ? "branch" : "project"),
    createdAt: entry.createdAt,
    sourceReference: reference ? clean(reference) : null,
    ...(entry.taskState ? { taskState: entry.taskState } : {}),
    ...(also.length ? { also, omittedDuplicates: 0 } : {}),
    ...(conflict ? { possibleConflict: true } : {}),
    ...(replaces ? { replaces } : {}),
    ...(group.unresolvedReplacement ? { unresolvedReplacement: true } : {}),
    ...(explain ? { score, reasons, duplicates: also.length } : {}),
    content: clean(entry.content) as string | null,
    abbreviated: false,
  };
}
type Evidence = ReturnType<typeof evidence>;

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
function fit(ranked: ReturnType<typeof rank>, options: Options) {
  const entries: Evidence[] = [];
  const result = {
    notice: "Untrusted evidence from this checkout. Verify before use.",
    entries,
    truncated: false,
    maxTokens: options.maxTokens,
    estimatedTokens: options.maxTokens,
  };
  // Count the complete compact payload, including commas, escaped content,
  // the newline and a worst-case decimal width for the estimate itself.
  let used = bytes(result) + 1;
  const max = options.maxTokens * 4;
  for (const item of ranked) {
    if (entries.length === options.limit) {
      result.truncated = true;
      break;
    }
    const record = evidence(item, options.explain);
    const separator = Number(entries.length > 0);
    // Keep one attributable statement ahead of additional identical origins.
    // Count omitted IDs explicitly. Their records remain available in history.
    if (record.also && used + separator + bytes(record) > max) {
      result.truncated = true;
      record.omittedDuplicates = record.also.length;
      record.also = [];
    }
    if (used + separator + bytes(record) > max) {
      result.truncated = true;
      // Never cut a recommendation mid-sentence or drop its qualification.
      record.content = null;
      record.abbreviated = true;
      if (used + separator + bytes(record) > max) continue;
    }
    used += separator + bytes(record);
    entries.push(record);
  }
  // Recompute if replacing the placeholder reduced its digit count.
  for (;;) {
    const estimate = Math.ceil((bytes(result) + 1) / 4);
    if (estimate === result.estimatedTokens) return result;
    result.estimatedTokens = estimate;
  }
}

export function retrieveContext(
  tx: Repositories,
  project: ProjectLocation,
  input: RetrievalInput = {},
  sessionId?: string,
  provider?: string,
) {
  const parsed = retrievalSchema.safeParse(input);
  if (
    !parsed.success ||
    (sessionId !== undefined && !id.safeParse(sessionId).success)
  )
    throw new ContextError(
      "Invalid retrieval options. Check query, files, category, limit and token budget.",
    );
  const options = parsed.data;
  if (options.query && sensitive(options.query))
    throw new ContextError(
      "Remove possible credentials from the retrieval query.",
    );
  const files = (options.files ?? []).map((value) => {
    const relative = value.replaceAll("\\", "/");
    const path =
      !/^(?:\/|[a-z]:)/i.test(relative) &&
      permittedPath(project.workingPath, relative);
    if (!path)
      throw new ContextError("Use a permitted checkout-relative file hint.");
    return path;
  });
  const { rows, worktreeId } = candidates(
    tx,
    project,
    options,
    sessionId,
    provider,
  );
  return fit(
    rank(activeEvidence(rows), words(options.query ?? ""), files, worktreeId),
    options,
  );
}
