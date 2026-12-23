import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as engine from "@ctxflow/context-engine";
import { contextEntrySchema, recordVersion } from "@ctxflow/core";
import { openStorage } from "@ctxflow/storage";
import { fixture } from "./fixture.ts";

// Run in separate Node processes for comparable memory samples. Both
// readers use identical synthetic workloads, a warm store and resolved Git.
const baseline = process.argv.includes("--baseline");
// Keep the mixed fixture for the original acceptance measurement.
// In the dense workload the six targets sit 155–160 places back in one branch.
const dense = process.argv.includes("--dense");
const f = fixture();
try {
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: f.project,
      env: f.env,
      windowsHide: true,
    });
  git("init", "-q", "-b", "main");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--no-gpg-sign",
    "--allow-empty",
    "-qm",
    "seed",
  );
  engine.initializeProject(f.project, f.data);
  const project = engine.resolveProject(f.project, f.data);
  const topics = [
    "oauth",
    "billing",
    "uploads",
    "metrics",
    "caching",
    "queues",
  ];
  const count = 2048;
  const reader = new engine.ContextWorkflow(f.project, f.data);
  // Observe the branch using the normal capture path, before timing.
  reader.capture({
    category: "constraint",
    content: "Preserve the public interface",
    scope: "branch",
  });
  const writer = openStorage(f.data);
  const branchId = engine.selectBranch(project, writer)?.id;
  assert.ok(branchId);
  const targets: string[] = [];
  try {
    writer.transaction((tx) => {
      for (let i = 0; i < count; i++) {
        const topic = topics[dense ? i - (count - 160) : i];
        const at = new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString();
        const id = randomUUID();
        if (topic) targets.push(id);
        const category =
          dense || topic
            ? "decision"
            : i % 50 === 0
              ? "task"
              : i % 5 === 0
                ? "progress"
                : "file_change";
        tx.entries.insert(
          contextEntrySchema.parse({
            projectId: project.id,
            id,
            branchId,
            scope: "branch",
            category,
            createdAt: at,
            updatedAt: at,
            schemaVersion: recordVersion,
            content: topic
              ? `Handle ${topic} retries with exponential backoff`
              : dense
                ? `Keep retries bounded for component ${i} in the renderer`
                : `Review component ${i % 57} after change ${i} to shared layout and tests`,
            sourceReference: topic
              ? `src/${topic}.ts`
              : `src/components/${i % 57}.ts`,
            taskState: category === "task" ? "pending" : null,
          }),
        );
      }
    });
  } finally {
    writer.close();
  }
  const store = openStorage(f.data, "read");
  try {
    const list = new engine.ContextEngine(store);
    const sample = (i: number) => {
      const topic = topics[i % topics.length];
      const start = performance.now();
      const result = store.transaction((tx) =>
        baseline
          ? {
              entries: list.list(project.id, {
                branchId,
                includeShared: true,
                limit: 12,
              }),
            }
          : engine.retrieveContext(tx, project, {
              ...(dense ? { category: "decision" as const } : {}),
              ...(dense && i % 3 === 1 ? {} : { query: `${topic} retries` }),
              ...(dense && i % 3 === 0 ? {} : { files: [`src/${topic}.ts`] }),
              limit: 12,
              maxTokens: 2048,
            }),
      );
      const bytes = Buffer.byteLength(JSON.stringify(result));
      const elapsed = performance.now() - start;
      const hit = result.entries
        .slice(0, 5)
        .some((entry) => entry.id === targets[i % topics.length]);
      return { bytes, elapsed, hit };
    };
    for (let i = 0; i < 6; i++) sample(i);
    global.gc?.();
    const before = process.memoryUsage();
    const samples = [];
    let peakHeap = before.heapUsed,
      peakRss = before.rss;
    for (let i = 0; i < 60; i++) {
      samples.push(sample(i));
      const { heapUsed, rss } = process.memoryUsage();
      peakHeap = Math.max(peakHeap, heapUsed);
      peakRss = Math.max(peakRss, rss);
    }
    const times = samples.map((s) => s.elapsed).sort((a, b) => a - b);
    const hits = samples.filter((s) => s.hit).length;
    console.log(
      JSON.stringify({
        fixture: dense ? "dense" : "mixed",
        reader: baseline ? "chronological" : "ranked",
        rows: count + 1,
        requests: samples.length,
        hitsAt5: hits,
        medianMs: times[29],
        p95Ms: times[56],
        meanBytes: samples.reduce((n, s) => n + s.bytes, 0) / samples.length,
        peakHeapDelta: peakHeap - before.heapUsed,
        peakRss,
        peakRssDelta: peakRss - before.rss,
      }),
    );
    if (!baseline) {
      assert.equal(hits, samples.length);
      assert.ok(samples.every((s) => s.bytes <= 8192));
    }
  } finally {
    store.close();
  }
} finally {
  f.clean();
}
