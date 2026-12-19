import { stripVTControlCharacters } from "node:util";
import {
  branchOverview,
  ContextWorkflow,
  inspectBranch,
  resolveProject,
  retrievalSchema,
  selectBranch,
  withProjectStorage,
} from "@ctxflow/context-engine";
import { dataDirectory, statIfPresent } from "@ctxflow/core";
import { databaseFile } from "@ctxflow/storage";
import type { Command } from "commander";

const line = (value: string) =>
  stripVTControlCharacters(value).replace(/[\p{Cc}]/gu, " ");
function integer(value: string, minimum: number, maximum: number) {
  const parsed = Number(value);
  if (
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(parsed) ||
    parsed < minimum ||
    parsed > maximum
  ) {
    throw new Error(`Expected an integer from ${minimum} to ${maximum}.`);
  }
  return parsed;
}

function printBranches(
  rows: ReturnType<typeof branchOverview>,
  json?: boolean,
) {
  if (json) {
    console.log(JSON.stringify(rows));
    return;
  }
  if (rows.length === 0)
    console.log("No Git branches have been tracked for this project.");
  for (const row of rows)
    console.log(
      `${line(row.name)} [${row.current ? "current" : row.status}] ${row.id} | sessions ${row.recordedSessions} | activity ${row.lastActivityAt ?? "unavailable"} | checkpoint ${row.latestCheckpoint?.id ?? "unavailable"}`,
    );
}

function printRanked(
  result: ReturnType<ContextWorkflow["retrieve"]>,
  json?: boolean,
) {
  if (json) {
    console.log(JSON.stringify(result));
    return;
  }
  const lines = [result.notice];
  for (const row of result.entries) {
    lines.push(
      `${row.category} [${row.scope}] ${row.id} | ${row.source} (${row.verification}) | ${row.createdAt}`,
    );
    if (row.sourceReference) lines.push(row.sourceReference);
    if (row.taskState) lines.push(row.taskState);
    if (row.possibleConflict)
      lines.push("Possible conflict. Check the alternatives.");
    if (row.unresolvedReplacement) lines.push("Unresolved replacement.");
    if (row.omittedDuplicates)
      lines.push(`${row.omittedDuplicates} duplicate IDs omitted for budget.`);
    if (row.replaces) lines.push("Replaces " + row.replaces);
    lines.push(row.content ?? "[Content omitted for budget]");
    for (const other of row.also ?? [])
      lines.push(
        `Duplicate ${other.id} | ${other.source} (${other.verification})`,
      );
    if (row.reasons)
      lines.push(`Score ${row.score} · ${row.reasons.join(", ")}`);
  }
  if (!result.entries.length) lines.push("No matching evidence within budget.");
  lines.push(
    `~${result.estimatedTokens}/${result.maxTokens} tokens (JSON)${result.truncated ? " · shortened" : ""}`,
  );
  console.log(lines.join("\n"));
}

export function registerContextCommands(program: Command) {
  program
    .command("branches")
    .description("List tracked branch histories")
    .option("--json", "Print JSON")
    .action(({ json }: { json?: boolean }) => {
      const directory = dataDirectory();
      if (!statIfPresent(databaseFile(directory)))
        throw new Error("No local context database. Run ctxflow init first.");
      const project = resolveProject(process.cwd(), directory);
      withProjectStorage(directory, (store) => {
        if (!store.projects.get(project.id))
          throw new Error("Run ctxflow init in this project first.");
        printBranches(branchOverview(store, project), json);
      });
    });

  program
    .command("context")
    .description("Inspect stored context for a branch")
    .option("-b, --branch <branch>", "Branch name or tracked branch ID")
    .option("--history", "Show recorded branch events")
    .option("--session <id>", "Show events and entries for a session")
    .option("--all-branches", "Show a branch overview")
    .option("--limit <n>", "Number of records (default 30, ranked 12)")
    .option("--ranked", "Rank evidence in this checkout")
    .option("--query <text>", "Rank for a task or query")
    .option(
      "--file <path>",
      "Rank by a relative file hint (repeatable)",
      (path: string, prior: string[] = []) => [...prior, path],
    )
    .option("--category <name>", "Rank one evidence category")
    .option(
      "--max-tokens <n>",
      "Rank within an approximate JSON budget (128–8192)",
    )
    .option("--explain", "Explain ranked evidence")
    .option("--offset <n>", "Skip this many records", "0")
    .option("--json", "Print JSON")
    .action(
      (options: {
        branch?: string;
        history?: boolean;
        session?: string;
        allBranches?: boolean;
        limit?: string;
        ranked?: boolean;
        query?: string;
        file?: string[];
        category?: string;
        maxTokens?: string;
        explain?: boolean;
        offset: string;
        json?: boolean;
      }) => {
        if (
          options.ranked ||
          options.query !== undefined ||
          options.file ||
          options.category !== undefined ||
          options.maxTokens !== undefined ||
          options.explain
        ) {
          if (
            options.branch !== undefined ||
            options.history ||
            options.allBranches ||
            options.offset !== "0"
          )
            throw new Error(
              "Ranked retrieval uses the current checkout. Remove branch, history and offset options.",
            );
          const parsed = retrievalSchema.safeParse({
            query: options.query,
            files: options.file,
            category: options.category,
            explain: options.explain,
            limit:
              options.limit === undefined
                ? undefined
                : integer(options.limit, 1, 50),
            maxTokens:
              options.maxTokens === undefined
                ? undefined
                : integer(options.maxTokens, 128, 8192),
          });
          if (!parsed.success)
            throw new Error(
              "Invalid ranked retrieval options. Check category, query and file hints.",
            );
          const workflow = new ContextWorkflow(process.cwd(), dataDirectory());
          printRanked(
            workflow.retrieve(parsed.data, options.session),
            options.json,
          );
          return;
        }
        if (
          options.allBranches &&
          (options.branch || options.session || options.history)
        ) {
          throw new Error(
            "Use --all-branches on its own or select one branch for history.",
          );
        }
        const directory = dataDirectory();
        if (!statIfPresent(databaseFile(directory)))
          throw new Error("No local context database. Run ctxflow init first.");
        const project = resolveProject(process.cwd(), directory);
        withProjectStorage(directory, (store) => {
          if (!store.projects.get(project.id))
            throw new Error("Run ctxflow init in this project first.");
          if (options.allBranches) {
            printBranches(branchOverview(store, project), options.json);
            return;
          }
          const branch = selectBranch(project, store, options.branch);
          const report = inspectBranch(store, project, branch, {
            limit: integer(options.limit ?? "30", 1, 200),
            offset: integer(options.offset, 0, Number.MAX_SAFE_INTEGER),
            ...(options.session ? { sessionId: options.session } : {}),
          });
          if (options.json) {
            console.log(JSON.stringify({ project: project.id, ...report }));
            return;
          }
          const label =
            branch?.name ??
            project.git?.headRef?.slice(11) ??
            (project.git ? "detached HEAD" : "shared project context");
          console.log(
            `Project: ${line(project.name)}\nCheckout: ${line(project.git?.headRef?.slice(11) ?? (project.git ? "detached HEAD" : "non-Git project"))}\nContext: ${line(label)}`,
          );
          console.log(
            `Checkpoint: ${report.checkpoint ? `${report.checkpoint.id} (${report.checkpoint.createdAt}) @ ${report.checkpoint.commit ?? "unknown commit"}` : "unavailable"}\nFreshness: ${report.lastActivityAt ?? "no recorded activity"}\nLast active agent: ${line(report.lastActiveAgent ?? "unavailable")}\nLatest session: ${report.latestSession?.id ?? "unavailable"}`,
          );
          if (report.sessionSpansBranches)
            console.log("This session also has activity outside this branch.");
          if (options.history || options.session) {
            for (const { sequence, event } of report.recentActivity)
              console.log(
                `#${sequence} ${event.timestamp} ${event.eventType} | ${line(event.branchNameAtEvent ?? "unattributed")} @ ${event.commitShaAtEvent ?? "unknown commit"} | session ${event.sessionId ?? "none"}`,
              );
            if (!report.recentActivity.length)
              console.log("No events matched this selection.");
          } else {
            console.log(
              `Recent activity: ${report.recentActivity.map(({ event }) => event.eventType).join(", ") || "unavailable"}`,
            );
            for (const [label, entries] of [
              ["Decisions", report.decisions],
              ["Completed tasks", report.completed],
              ["Pending tasks", report.pending],
              ["Known issues", report.issues],
            ] as const) {
              console.log(`${label}: ${entries.length ? "" : "unavailable"}`);
              for (const entry of entries)
                console.log(
                  `  ${line(entry.content)} [reported, ${line(entry.branchNameAtEvent ?? "unattributed")} @ ${entry.commitShaAtEvent ?? "unknown commit"}]`,
                );
            }
          }
          for (const entry of report.entries)
            console.log(
              `${entry.category} [${line(entry.branchNameAtEvent ?? "unattributed")} @ ${entry.commitShaAtEvent ?? "unknown commit"}]: ${line(entry.content)}`,
            );
        });
      },
    );
}
