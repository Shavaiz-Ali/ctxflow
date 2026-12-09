import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { delimiter, isAbsolute, join, relative, sep } from "node:path";
import { locateProject, statIfPresent } from "./paths.js";

export interface GitState {
  rootPath: string;
  commonDir: string;
  gitDir: string;
  headRef: string | null;
  commit: string | null;
  linked: boolean;
  refs: Map<string, string>;
  worktreePaths: string[];
}

function contains(parent: string, target: string) {
  const path = relative(parent, target);
  return (
    path === "" ||
    (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`))
  );
}

function executable(root: string): string {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(dir) || contains(root, dir)) continue;
    try {
      const candidate = realpathSync.native(
        join(dir, process.platform === "win32" ? "git.exe" : "git"),
      );
      if (!contains(root, candidate) && statIfPresent(candidate)?.isFile())
        return candidate;
    } catch {
      // A PATH entry may be unavailable.
    }
  }
  throw new Error(
    "Git is required to inspect this project. Install Git and add it to PATH.",
  );
}

function runGit(path: string, root: string, args: string[]) {
  // Ignore inherited overrides and keep reachability checks offline even in
  // partial clones. Objects missing locally leave provenance uncertain.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)),
  );
  return spawnSync(path, ["--no-optional-locks", "-C", root, ...args], {
    encoding: "utf8",
    env: { ...env, GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1" },
    timeout: 3000,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
  });
}

export function commitReachability(
  git: GitState | null,
  source: string | null,
): "reachable" | "not_reachable" | "unknown" {
  if (
    !git?.commit ||
    !source ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(source)
  )
    return "unknown";
  try {
    if (source === git.commit) return "reachable";
    const bin = executable(git.rootPath);
    const result = runGit(bin, git.rootPath, [
      "merge-base",
      "--is-ancestor",
      source,
      git.commit,
    ]);
    if (result.status === 0) return "reachable";
    if (result.status === 1 && !result.error) {
      const shallow = runGit(bin, git.rootPath, [
        "rev-parse",
        "--is-shallow-repository",
      ]);
      if (shallow.status === 0 && shallow.stdout.trim() === "false")
        return "not_reachable";
    }
  } catch {
    // Retrieval still works if Git becomes unavailable.
  }
  return "unknown";
}

export function inspectGit(
  directory: string,
  checkoutOnly = false,
): GitState | null {
  const { rootPath } = locateProject(directory);
  if (!statIfPresent(join(rootPath, ".git"))) return null;
  const path = executable(rootPath);
  function run(args: string[], missingStatus?: number): string | null {
    const result = runGit(path, rootPath, args);
    if (result.status === 0) return result.stdout;
    if (!result.error && result.status === missingStatus) return null;
    throw new Error(
      "Git inspection failed. Check that this is an accessible Git worktree.",
    );
  }
  const canonical = (arg: string) => {
    const value = run(["rev-parse", "--path-format=absolute", arg]);
    if (!value) throw new Error("Git did not return the expected path.");
    return realpathSync.native(value.replace(/\r?\n$/, ""));
  };
  const headRef = run(["symbolic-ref", "--quiet", "HEAD"], 1)?.trim() ?? null;
  const revision = headRef?.startsWith("refs/") ? headRef : "HEAD";
  const dirs = run([
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
    "--absolute-git-dir",
    // In checkout-only mode one process can also resolve the selected ref.
    // --revs-only omits the third line for an unborn branch.
    ...(checkoutOnly ? ["--revs-only", revision] : []),
  ])
    ?.replace(/\r?\n$/, "")
    .split(/\r?\n/);
  const batched =
    dirs?.length === 2 ||
    (checkoutOnly &&
      dirs?.length === 3 &&
      /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(dirs[2] ?? ""));
  const commonDir =
    batched && dirs?.[0]
      ? realpathSync.native(dirs[0])
      : canonical("--git-common-dir");
  const gitDir =
    batched && dirs?.[1]
      ? realpathSync.native(dirs[1])
      : canonical("--absolute-git-dir");
  const commit =
    checkoutOnly && batched
      ? (dirs?.[2] ?? null)
      : (run(
          [
            "rev-parse",
            "--verify",
            "--quiet",
            checkoutOnly ? revision : "HEAD",
          ],
          1,
        )?.trim() ?? null);
  const refs = new Map<string, string>();
  // Hooks observe just this checkout. A partial observation must never be
  // used to archive other worktrees or branches.
  if (checkoutOnly) {
    if (headRef && commit) refs.set(headRef, commit);
    return {
      rootPath,
      commonDir,
      gitDir,
      headRef,
      commit,
      linked: gitDir !== commonDir,
      refs,
      worktreePaths: [rootPath],
    };
  }
  for (const row of (
    run([
      "for-each-ref",
      "--format=%(refname)%00%(objectname)",
      "refs/heads/",
    ]) ?? ""
  ).split(/\r?\n/)) {
    const [ref, sha] = row.split("\0");
    if (ref && sha) refs.set(ref, sha);
  }
  const worktreePaths = (run(["worktree", "list", "--porcelain", "-z"]) ?? "")
    .split("\0")
    .filter((value) => value.startsWith("worktree "))
    .map((value) => value.slice(9))
    .flatMap((value) => {
      try {
        return [realpathSync.native(value)];
      } catch {
        return [];
      }
    });
  return {
    rootPath: canonical("--show-toplevel"),
    commonDir,
    gitDir,
    headRef,
    commit,
    linked: gitDir !== commonDir,
    refs,
    worktreePaths,
  };
}
