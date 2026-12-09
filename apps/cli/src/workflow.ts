import { stripVTControlCharacters } from "node:util";
import { ContextWorkflow } from "@ctxflow/context-engine";
import { captureInputSchema, dataDirectory } from "@ctxflow/core";
import type { Command } from "commander";
import { captureSetting } from "./integrations.js";

const line = (value: string) =>
  stripVTControlCharacters(value).replace(/[\p{Cc}]/gu, " ");
type SnapshotView = ReturnType<ContextWorkflow["getSnapshot"]>;
type HandoffView = ReturnType<ContextWorkflow["getHandoff"]>;

const sectionLabels = {
  decisions: "Decisions",
  constraints: "Constraints",
  pendingTasks: "Pending tasks",
  completedTasks: "Completed tasks",
  unclassifiedTasks: "Tasks without recorded status",
  progress: "Progress",
  issues: "Known issues",
  fileChanges: "File changes",
  handoffNotes: "Handoff notes",
};

function printContext(context: SnapshotView["context"], moreEntries = false) {
  let printed = false;
  for (const label of Object.keys(
    sectionLabels,
  ) as (keyof typeof sectionLabels)[]) {
    if (!context[label].length) continue;
    printed = true;
    console.log(sectionLabels[label]);
    for (const entry of context[label]) {
      console.log(
        `  - ${line(entry.content)}${entry.truncated ? " [excerpt]" : ""}`,
      );
      const location = entry.branchNameAtEvent ?? entry.scope ?? "unattributed";
      const branchOverride = entry.capture?.branchOverride
        ? `; branch override from ${entry.capture.observedBranch ?? "detached HEAD"} @ ${entry.capture.observedCommit ?? "unknown"}`
        : "";
      console.log(
        `    ${line(`${entry.id} | ${location} @ ${entry.commitShaAtEvent ?? "unknown"} | ${entry.capture?.source ?? "legacy source"} | ${entry.createdAt}${branchOverride}${entry.sourceReference ? ` | ref ${entry.sourceReference}` : ""}`)}`,
      );
    }
  }
  if (!printed) console.log("No recorded context matches this selection.");
  if (moreEntries)
    console.log(
      "Showing recent evidence. Use ctxflow context to inspect more entries.",
    );
}

function printSnapshot(view: Pick<SnapshotView, "snapshot" | "context">) {
  const { snapshot } = view;
  console.log(`Snapshot ${snapshot.id} | ${snapshot.createdAt}`);
  if (snapshot.details)
    console.log(
      `Branch ${line(snapshot.details.branchName ?? "shared")} | Commit ${snapshot.details.commitSha ?? "unknown"}`,
    );
  printContext(view.context, snapshot.details?.moreEntries);
}

function printHandoff(view: HandoffView) {
  const { handoff, provenance } = view;
  console.log(`Handoff ${handoff.id} | ${handoff.createdAt}`);
  console.log(
    `Source ${line(provenance.sourceBranch ?? "unattributed")} @ ${provenance.sourceCommit ?? "unknown"} | Current ${line(provenance.currentBranch ?? "unattached")} @ ${provenance.currentCommit ?? "unknown"}`,
  );
  console.log(
    `Provider ${handoff.details?.sourceProvider ?? "unavailable"} | Target ${handoff.details?.targetProvider ?? "any"}`,
  );
  if (provenance.branchMatch === "different")
    console.log("This handoff comes from a different branch.");
  console.log(
    `Source commit reachability: ${provenance.reachability}. Working-tree changes are unverified.`,
  );
  printSnapshot(view);
}

type Output = { json?: boolean; branch?: string; session?: string };
const workflow = () => new ContextWorkflow(process.cwd(), dataDirectory());
function selectedBranch(options: Output) {
  return options.branch ? { branch: options.branch } : {};
}
function selectedSession(options: Output) {
  const sessionId = options.session ?? process.env.CTXFLOW_SESSION_ID;
  return sessionId ? { sessionId } : {};
}

export function registerWorkflowCommands(program: Command) {
  program
    .command("capture <category-or-action> [content]")
    .description(
      "Record explicit context or manage automatic capture with enable, disable, or status",
    )
    .option("-b, --branch <branch>", "Record against an explicit local branch")
    .option("--scope <scope>", "Project, branch, or session")
    .option(
      "--source <provider>",
      "Record the reported source, such as manual or codex",
    )
    .option("--session <id>", "Attach a recorded active session")
    .option("--reference <text>", "Record a source reference as text")
    .option("--task-state <state>", "Pending or completed for a task")
    .option("--json", "Print JSON")
    .action(
      (
        category: string,
        content: string | undefined,
        options: Output & {
          scope?: string;
          source?: string;
          reference?: string;
          taskState?: string;
        },
      ) => {
        if (
          content === undefined &&
          ["enable", "disable", "status"].includes(category)
        ) {
          captureSetting(category, options.json);
          return;
        }
        const request = captureInputSchema.safeParse({
          category,
          content,
          scope: options.scope,
          source: options.source,
          sourceReference: options.reference,
          taskState: options.taskState,
          ...selectedBranch(options),
          ...selectedSession(options),
        });
        if (!request.success)
          throw new Error(
            request.error.issues
              .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
              .join("; "),
          );
        {
          const result = workflow().capture(request.data);
          if (options.json) console.log(JSON.stringify(result));
          else {
            const entry = result.entry;
            console.log(
              `${result.duplicate ? "Already recorded" : "Captured"} ${entry.category} ${entry.id} | ${line(entry.branchNameAtEvent ?? entry.scope ?? "unattributed")}`,
            );
            if (entry.capture?.branchOverride)
              console.log(
                `Branch override from ${line(entry.capture.observedBranch ?? "detached HEAD")} to ${line(entry.branchNameAtEvent ?? "unattributed")}.`,
              );
          }
        }
      },
    );

  program
    .command("snapshot")
    .description("Save a snapshot of persisted context")
    .option("-b, --branch <branch>", "Select a branch")
    .option("--json", "Print JSON")
    .action((options: Output) => {
      const snapshot = workflow().snapshot(selectedBranch(options));
      if (options.json) console.log(JSON.stringify(snapshot));
      else printSnapshot(snapshot);
    });
  program
    .command("handoff")
    .description("Save a reusable context handoff")
    .option("-b, --branch <branch>", "Select the source branch")
    .option("--to <provider>", "Set the intended provider")
    .option("--session <id>", "Attach a recorded source session")
    .option("--json", "Print JSON")
    .action((options: Output & { to?: string }) => {
      const view = workflow().handoff({
        ...selectedBranch(options),
        ...selectedSession(options),
        ...(options.to ? { targetProvider: options.to } : {}),
      });
      if (options.json) console.log(JSON.stringify(view));
      else {
        console.log(
          `Handoff ${view.handoff.id} | Target ${view.handoff.details?.targetProvider ?? "any"}`,
        );
        printSnapshot(view);
      }
    });
  program
    .command("resume")
    .description("Prepare context and a handoff for continued work")
    .option("-b, --branch <branch>", "Select a branch")
    .option("--handoff <id>", "Select an exact handoff")
    .option("--json", "Print JSON")
    .action((options: Output & { handoff?: string }) => {
      const view = workflow().resume({
        ...selectedBranch(options),
        ...(options.handoff ? { handoffId: options.handoff } : {}),
      });
      if (options.json) {
        console.log(JSON.stringify(view));
        return;
      }
      console.log(
        `Project ${line(view.project.name)} | Context ${line(view.selectedBranch ?? "shared")} | Checkout ${line(view.currentBranch ?? "unattached")}`,
      );
      console.log(
        `Freshness ${view.details.lastActivityAt ?? "unavailable"} | Last agent ${view.details.lastActiveAgent ?? "unavailable"} | Checkpoint ${view.checkpoint?.id ?? "unavailable"}`,
      );
      if (view.branchMismatch)
        console.log(
          "This selection refers to a different branch than the checkout.",
        );
      printContext(view.context, view.details.moreEntries);
      if (view.handoff) printHandoff(view.handoff);
      else console.log("No handoff matches this selection.");
    });
}
