import { stripVTControlCharacters } from "node:util";
import {
  type ContextEntry,
  categorySchema,
  hasSensitiveValue,
  id,
  permittedPath,
} from "@ctxflow/core";
import type { EntryAudience, Repositories } from "@ctxflow/storage";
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

type Hints = { terms: Set<string>; files: string[] };
const termWeight = 54;
const pathWeight = 60;
const recentSize = 32;
const extraGroups = 16;
const searchDepth = 512;

function safeEntry(entry: ContextEntry) {
  return ![entry.content, entry.sourceReference, entry.capture?.source].some(
    (value) => value && sensitive(value),
  );
}

// Use the same Unicode terms, path normalization and weights for admission
// and final ranking. Replacement links are relationships, never search text.
function matchEvidence(
  content: string,
  reference: string | null,
  { terms, files }: Hints,
  award: (points: number, reason: string) => void,
) {
  const ref = reference?.replaceAll("\\", "/") ?? "";
  if (terms.size) {
    const tokens = words(content + " " + ref);
    const hits = [...terms].filter((term) => tokens.has(term)).length;
    award(
      Math.round((termWeight * hits) / terms.size),
      `query terms ${hits}/${terms.size}`,
    );
  }
  if (files.length) {
    const path = ref.replace(/:\d+(?::\d+)?$/, "").replace(/^\.\//, "");
    if (files.includes(path)) award(pathWeight, "source path");
    else if (files.some((file) => content.replaceAll("\\", "/").includes(file)))
      award(32, "path in text");
  }
}

// A saturated category may hide a more useful older record. Scan only this
// authorized slice in descending order. Retain a bounded set of matches in
// addition to the normal page. Empty hints take exactly the original path.
function selectPage(
  read: (limit: number, before?: ContextEntry) => ContextEntry[],
  hints: Hints,
) {
  const page = read(recentSize);
  const recent = page.filter(safeEntry);
  if (page.length < recentSize || !(hints.terms.size || hints.files.length))
    return activeEvidence(recent);
  const recentIds = new Set(recent.map((e) => e.id));
  const scores = new Map<string, number>();
  const matches: ContextEntry[] = [];
  const maxSignal =
    (hints.terms.size ? termWeight : 0) + (hints.files.length ? pathWeight : 0);
  // Later pages cannot beat a full set of perfect matches on the
  // (signal, time, ID) admission order. Recheck after grouping because
  // duplicates and superseded decisions must not fill these slots.
  let perfect = 0;
  function selected() {
    const active = activeEvidence([...recent, ...matches]);
    const older = active
      .filter((g) => scores.has(g.entry.id))
      .sort(
        (a, b) =>
          (scores.get(b.entry.id) ?? 0) - (scores.get(a.entry.id) ?? 0) ||
          newer(a.entry, b.entry),
      )
      .slice(0, extraGroups);
    return { recent: active.filter((g) => recentIds.has(g.entry.id)), older };
  }
  // Advance on the last authorized row even if it failed the privacy
  // check. This cursor exists only inside the current read transaction.
  let before = page.at(-1);
  for (let remaining = searchDepth - recentSize; before && remaining > 0; ) {
    const batch = Math.min(96, remaining);
    const rows = read(batch, before);
    remaining -= rows.length;
    before = rows.at(-1);
    for (const row of rows) {
      if (!safeEntry(row)) continue;
      const link = row.sourceReference?.startsWith("supersedes:");
      let signal = 0;
      matchEvidence(
        row.content,
        link ? null : row.sourceReference,
        hints,
        (points) => {
          signal += points;
        },
      );
      if (signal > 0) {
        scores.set(row.id, signal);
        if (signal === maxSignal) perfect++;
      }
      // A newer replacement may use entirely different language. Resolve
      // those edges before selecting older matches to avoid reviving stale advice.
      if (signal > 0 || (link && row.category === "decision"))
        matches.push(row);
    }
    if (rows.length < batch || !remaining) break;
    if (perfect >= extraGroups) {
      const groups = selected();
      // A lower ID in the next page can still supersede a match at
      // the same timestamp. Wait until all winners are newer than
      // the cursor, without extending the hard search horizon.
      const boundary = before?.createdAt;
      if (
        groups.older.length === extraGroups &&
        groups.older.every(
          (g) =>
            scores.get(g.entry.id) === maxSignal &&
            g.entry.createdAt !== boundary,
        )
      )
        return [...groups.recent, ...groups.older];
    }
  }
  const groups = selected();
  return [...groups.recent, ...groups.older];
}

function candidates(
  tx: Repositories,
  project: ProjectLocation,
  options: Options,
  hints: Hints,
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

  // The same repository predicates apply before LIMIT to every page.
  const groups: Group[] = [];
  for (const category of options.category
    ? [options.category]
    : categorySchema.options) {
    function collect(audience: EntryAudience) {
      groups.push(
        ...selectPage(
          (limit, before) =>
            tx.entries.list(
              project.id,
              {
                category,
                limit,
                offset: 0,
                branchId: audience.scope === "project" ? null : branchId,
                ...(audience.scope === "session" && sessionId
                  ? { sessionId }
                  : {}),
              },
              audience,
              before,
            ),
          hints,
        ),
      );
    }
    collect({ scope: "project" });
    if (branchId) collect({ scope: "branch" });
    if (sessionId && (!project.git || branchId || !project.git.headRef)) {
      collect({
        scope: "session",
        worktreeId,
        ...(project.git && !branchId
          ? { detachedCommit: project.git.commit }
          : {}),
      });
    }
  }
  return { worktreeId, groups: groups.sort((a, b) => newer(a.entry, b.entry)) };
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

// A duplicate group's representative is its newest member. Preserve the
// exact referenced record for chronology and the group for retirement.
type Target = { entry: ContextEntry; group: Group };

// Storage admits unscoped legacy rows only to the corresponding shared
// audience after excluding rows with a session. Keep stored rows unchanged.
function scopeOf(entry: ContextEntry) {
  return entry.scope ?? (entry.branchId ? "branch" : "project");
}

// Use the same eligible edges for retirement and cycle detection. A raw
// pointer to a future record cannot invalidate the rest of a valid chain.
function eligibleTarget(group: Group, byId: Map<string, Target>) {
  const { entry } = group;
  const link = entry.sourceReference;
  if (entry.category !== "decision" || !link?.startsWith("supersedes:")) return;
  const prior = byId.get(link.slice("supersedes:".length));
  if (
    prior &&
    prior.group !== group &&
    prior.entry.category === "decision" &&
    scopeOf(prior.entry) === scopeOf(entry) &&
    prior.entry.branchId === entry.branchId &&
    (entry.scope !== "session" || prior.entry.sessionId === entry.sessionId) &&
    prior.entry.createdAt <= entry.createdAt
  )
    return prior;
}

// Capture timestamps have millisecond resolution. Equal times are valid
// for an explicit link, but malformed cyclic references must never hide all evidence.
function wouldCycle(group: Group, prior: Group, byId: Map<string, Target>) {
  let cursor: Group | undefined = prior;
  const seen = new Set<Group>();
  while (cursor && !seen.has(cursor)) {
    if (cursor === group) return true;
    seen.add(cursor);
    cursor = eligibleTarget(cursor, byId)?.group;
  }
  return false;
}

// Only exact, same-scope evidence shares a slot. Do not normalize code,
// negation, case or whitespace. Source identities survive independently.
function activeEvidence(rows: ContextEntry[]) {
  const groups = new Map<string, Group>();
  const byId = new Map<string, Target>();
  for (const entry of rows) {
    const key = JSON.stringify([
      scopeOf(entry),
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
    byId.set(entry.id, { entry, group });
  }
  // Resolve pointers only inside the already-authorized set. An invalid,
  // forgotten or out-of-window target must not leak even its identifier.
  for (const group of groups.values()) {
    const { entry, reference } = group;
    if (!reference?.startsWith("supersedes:")) continue;
    group.reference = null;
    if (entry.category !== "decision") continue;
    const prior = eligibleTarget(group, byId);
    if (prior && !wouldCycle(group, prior.group, byId)) {
      group.replaces = prior.entry.id;
      prior.group.replaced = true;
    } else group.unresolvedReplacement = true;
  }
  const active = [...groups.values()].filter((g) => !g.replaced);
  const references = new Map<string, Group[]>();
  for (const group of active) {
    const { entry, reference, replaces } = group;
    if (entry.category !== "decision" || (!reference && !replaces)) continue;
    const key = JSON.stringify([
      scopeOf(entry),
      entry.branchId,
      entry.scope === "session" ? entry.sessionId : null,
      reference,
      replaces,
    ]);
    const bucket = references.get(key);
    if (bucket) bucket.push(group);
    else references.set(key, [group]);
  }
  // Different provenance can split identical text across several groups.
  // Disagreement affects every active member, independent of input order.
  for (const bucket of references.values()) {
    const first = bucket[0];
    if (first && bucket.some((g) => g.entry.content !== first.entry.content)) {
      for (const group of bucket) group.conflict = true;
    }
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

function rank(groups: Group[], hints: Hints, tree: string | null) {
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
      matchEvidence(entry.content, reference, hints, award);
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
    scope: scopeOf(entry),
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
  const hints = { terms: words(options.query ?? ""), files };
  const { groups, worktreeId } = candidates(
    tx,
    project,
    options,
    hints,
    sessionId,
    provider,
  );
  return fit(rank(groups, hints, worktreeId), options);
}
