import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { claudeCodeAdapter } from "@ctxflow/adapter-claude-code";
import {
  acceptLifecycle,
  ContextWorkflow,
  initializeProject,
  resolveProject,
} from "@ctxflow/context-engine";
import { openStorage } from "@ctxflow/storage";
import { cliPath, fixture } from "./fixture.ts";

const scenarios = [
  {
    name: "authentication",
    goal: "Keep session authentication on the server",
    decision: "Rotate a short-lived session on login",
    old: "Store an application token in localStorage",
    task: "Add the expiration boundary test",
    completed: "Implemented the sign-in callback",
    issue: "Expired sessions can redirect twice",
    file: "src/auth/session.ts",
  },
  {
    name: "ui-redesign",
    goal: "Preserve keyboard navigation and contrast",
    decision: "Use native buttons for actions",
    old: "Use clickable div elements",
    task: "Verify focus after dialogs close",
    completed: "Updated settings layout",
    issue: "Focus returns to the wrong control",
    file: "src/settings/view.tsx",
  },
  {
    name: "bug-investigation",
    goal: "Preserve the existing sync data",
    decision: "Reproduce the duplicate event with a fixture",
    old: "Clear the database to recreate the issue",
    task: "Check replay after a lost acknowledgement",
    completed: "Narrowed it to reconnect handling",
    issue: "An interrupted subscriber repeats a task",
    file: "src/sync/replay.ts",
  },
  {
    name: "backend-refactoring",
    goal: "Keep response schemas compatible",
    decision: "Move repository access behind the existing service",
    old: "Expose SQLite row shapes through the route",
    task: "Migrate the last route to the service",
    completed: "Migrated account reads",
    issue: "Null timestamps differ in the old adapter",
    file: "src/api/accounts.ts",
  },
  {
    name: "branch-feature",
    goal: "Keep separate behavior for the preview branch",
    decision: "Gate draft export in the preview branch",
    old: "Enable draft export in every branch",
    task: "Finish the preview export tests",
    completed: "Added the draft flag",
    issue: "Export does not handle an empty workspace",
    file: "src/export/draft.ts",
  },
  {
    name: "linked-worktree",
    goal: "Share decisions while keeping branch edits separate",
    decision: "Write audit events from the registered checkout",
    old: "Infer checkout from the last active session",
    task: "Verify the second worktree checkpoint",
    completed: "Registered the linked checkout",
    issue: "Detached worktree needs special handling",
    file: "src/git/worktree.ts",
    linked: true,
  },
];

type Row = {
  id: string;
  text: string;
  category: string;
  checkoutEvidence?: string;
  branch: string | null;
  commit: string | null;
  reference?: string;
  scope: string;
};
const results = [];
for (const scenario of scenarios) {
  const env = fixture();
  const run = (cwd: string, executable: string, args: string[]) => {
    const result = spawnSync(executable, args, {
      cwd,
      env: env.env,
      encoding: "utf8",
      timeout: 35_000,
      windowsHide: true,
    });
    if (result.status !== 0)
      throw new Error(
        result.stderr || result.error?.message || "Fixture command failed.",
      );
  };
  const git = (cwd: string, ...args: string[]) => run(cwd, "git", args);
  const commit = (cwd: string) =>
    git(
      cwd,
      "-c",
      "user.name=CtxFlow Evaluation",
      "-c",
      "user.email=eval@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--allow-empty",
      "-m",
      "scenario",
    );
  try {
    git(env.project, "init", "--quiet", "-b", "main");
    commit(env.project);
    git(env.project, "branch", "unrelated");
    const checkout = scenario.linked
      ? join(env.base, "linked worktree")
      : env.project;
    const branch = scenario.linked ? "linked" : "main";
    if (scenario.linked)
      git(env.project, "worktree", "add", "--quiet", "-b", branch, checkout);
    const main = initializeProject(env.project, env.data);
    initializeProject(checkout, env.data);
    const project = resolveProject(checkout, env.data);
    if (main.id !== project.id)
      throw new Error("Worktree project identity changed.");
    run(checkout, process.execPath, [
      cliPath,
      "connect",
      "claude-code",
      "--yes",
    ]);
    run(checkout, process.execPath, [cliPath, "capture", "enable"]);

    const workflow = new ContextWorkflow(checkout, env.data);
    const capture = (request: Parameters<ContextWorkflow["capture"]>[0]) =>
      workflow.capture(request).entry;
    // Seed a separate assertion with different casing so the evaluator
    // exercises duplicate handling even when SQLite keeps both records.
    capture({
      category: "constraint",
      scope: "project",
      content: scenario.goal.toUpperCase(),
    });
    await setTimeout(10);
    const constraint = capture({
      category: "constraint",
      scope: "project",
      content: scenario.goal,
    });
    const branchConstraint = capture({
      category: "constraint",
      scope: "branch",
      content: `Keep branch ${branch} behavior isolated`,
    });
    const old = capture({
      category: "decision",
      scope: "branch",
      content: scenario.old,
      sourceReference: "ADR-001",
    });
    const historical = capture({
      category: "issue",
      scope: "branch",
      content: scenario.issue,
      sourceReference: scenario.file,
    });
    commit(checkout);
    await setTimeout(10);
    const decision = capture({
      category: "decision",
      scope: "branch",
      content: scenario.decision,
      sourceReference: "ADR-001",
    });
    const task = capture({
      category: "task",
      scope: "branch",
      content: scenario.task,
      taskState: "pending",
      sourceReference: "TASK-001",
    });
    capture({
      category: "task",
      scope: "branch",
      content: scenario.completed,
      taskState: "completed",
      sourceReference: "TASK-002",
    });
    capture({
      category: "decision",
      scope: "branch",
      content: "FORK PRIVATE EVALUATION",
      branch: "unrelated",
    });
    const foreign = join(env.base, "isolated project");
    mkdirSync(foreign);
    initializeProject(foreign, env.data);
    new ContextWorkflow(foreign, env.data).capture({
      category: "constraint",
      content: "OTHER PROJECT PRIVATE EVALUATION",
    });

    const store = openStorage(env.data, "existing");
    try {
      const [installation] = store.hooks.installations(
        project.id,
        project.workingPath,
      );
      const payload = claudeCodeAdapter.hook.decode({
        cwd: checkout,
        session_id: randomUUID(),
        hook_event_name: "SessionStart",
        source: "startup",
      });
      if (!installation || !payload)
        throw new Error("Missing evaluation hook registration.");
      const started = performance.now();
      const output = acceptLifecycle(
        store,
        "claude-code",
        installation.id,
        project.workingPath,
        payload,
      );
      const latencyMs = Math.round((performance.now() - started) * 100) / 100;
      if (!output) throw new Error("Startup did not yield context.");
      output.confirm();
      const rows = output.text
        .split("\n")
        .filter((line) => line.startsWith("{"))
        .map((line) => JSON.parse(line) as Row);
      const byId = new Map(rows.map((row) => [row.id, row]));
      const originals = rows.map((row) =>
        JSON.stringify([
          row.scope,
          row.branch,
          row.category,
          row.text.trim().replace(/\s+/g, " ").toLowerCase(),
        ]),
      );
      const inspected = [
        constraint,
        branchConstraint,
        decision,
        task,
        historical,
      ];
      const provenance =
        inspected.filter((entry) => {
          const actual = byId.get(entry.id);
          return (
            actual &&
            actual.branch === entry.branchNameAtEvent &&
            actual.commit === entry.commitShaAtEvent &&
            (actual.reference ?? null) === entry.sourceReference
          );
        }).length / inspected.length;
      results.push({
        scenario: scenario.name,
        decisionRecall: Number(byId.has(decision.id)),
        pendingTaskRecall: Number(byId.has(task.id)),
        constraintRecall:
          [constraint, branchConstraint].filter((entry) => byId.has(entry.id))
            .length / 2,
        staleDetection: Number(
          !byId.has(old.id) &&
            byId.get(historical.id)?.checkoutEvidence === "historical",
        ),
        branchRelevance: rows.length
          ? rows.filter((row) => !row.branch || row.branch === branch).length /
            rows.length
          : 0,
        duplicateRate: rows.length
          ? 1 - new Set(originals).size / rows.length
          : 0,
        contextBytes: Buffer.byteLength(output.text),
        latencyMs,
        provenance,
        crossProjectLeakage: Number(
          output.text.includes("OTHER PROJECT PRIVATE EVALUATION"),
        ),
        otherBranchLeakage: Number(
          output.text.includes("FORK PRIVATE EVALUATION"),
        ),
      });
    } finally {
      store.close();
    }
  } finally {
    env.clean();
  }
}
console.log(JSON.stringify(results, null, 2));
if (
  results.some(
    (row) =>
      row.decisionRecall !== 1 ||
      row.pendingTaskRecall !== 1 ||
      row.constraintRecall !== 1 ||
      row.staleDetection !== 1 ||
      row.branchRelevance !== 1 ||
      row.duplicateRate !== 0 ||
      row.provenance !== 1 ||
      row.crossProjectLeakage ||
      row.otherBranchLeakage,
  )
)
  process.exitCode = 1;
