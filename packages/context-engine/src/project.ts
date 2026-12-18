import { randomUUID } from "node:crypto";
import {
  accessSync,
  constants,
  linkSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import {
  ensurePrivateDirectory,
  type GitState,
  id,
  inspectGit,
  isFsError,
  locateProject,
  now,
  type Project,
  projectIdentity,
  statIfPresent,
  verifyPrivateMode,
} from "@ctxflow/core";
import {
  databaseFile,
  openStorage,
  type Repositories,
  type Storage,
  storageCause,
} from "@ctxflow/storage";
import { createEvent, LocalEventBus } from "@ctxflow/sync";
import { z } from "zod";

const configSchema = z.strictObject({ version: z.literal(1), projectId: id });
export class ContextError extends Error {}
export type ConfigState = "missing" | "valid" | "invalid";
export type ProjectLocation = Pick<Project, "id" | "name" | "rootPath"> & {
  workingPath: string;
  git: GitState | null;
};
export type ProjectStatus = {
  project: Pick<ProjectLocation, "id" | "name" | "rootPath" | "workingPath"> & {
    branch: string | null;
  };
  configuration: ConfigState;
  dataDirectory: string;
  database: {
    state: "missing" | "healthy" | "unavailable";
    schemaVersion?: number;
    cause?: ReturnType<typeof storageCause> | "missing";
  };
  registered: boolean;
};

function locate(directory: string): ProjectLocation {
  const location = locateProject(directory);
  const git = inspectGit(location.rootPath);
  const rootPath = git?.worktreePaths[0] ?? location.rootPath;
  return {
    rootPath,
    name: basename(rootPath) || location.name,
    id: projectIdentity(rootPath),
    workingPath: location.rootPath,
    git,
  };
}

function match(
  location: ProjectLocation,
  store: Repositories,
): ProjectLocation {
  if (!location.git) return location;
  const { commonDir, worktreePaths } = location.git;
  const associated = store.git.projectForCommonDir(commonDir);
  const candidates = new Set(
    [
      associated,
      ...worktreePaths.map((path) => store.git.legacyId(path)),
    ].filter((value): value is string => value !== undefined),
  );
  if (candidates.size > 1) {
    throw new Error(
      "Multiple existing project IDs match these Git worktrees. Preserve and review the registrations before associating this repository.",
    );
  }
  const [candidate] = candidates;
  const stored = candidate && store.projects.get(candidate);
  return stored
    ? {
        ...location,
        id: stored.id,
        rootPath: stored.rootPath,
        name: stored.name,
      }
    : location;
}

export function resolveProject(
  directory: string,
  dataDirectory?: string,
  existingStore?: Repositories,
): ProjectLocation {
  const location = locate(directory);
  if (existingStore) return match(location, existingStore);
  if (
    dataDirectory &&
    location.git &&
    statIfPresent(databaseFile(dataDirectory))
  ) {
    let store: Storage;
    try {
      store = openStorage(dataDirectory, "read");
    } catch {
      return location;
    }
    try {
      return match(location, store);
    } finally {
      store.close();
    }
  }
  return location;
}

function configPaths(project: ProjectLocation) {
  const directory = join(project.workingPath, ".ctxflow");
  return { directory, filename: join(directory, "project.json") };
}

export function configurationState(project: ProjectLocation): ConfigState {
  const { directory, filename } = configPaths(project);
  try {
    if (!statIfPresent(directory)) return "missing";
    ensurePrivateDirectory(directory);
    const info = statIfPresent(filename);
    if (!info) return "missing";
    if (!info.isFile() || info.size > 4096) return "invalid";
    verifyPrivateMode(info, 0o177);
    const config = configSchema.safeParse(
      JSON.parse(readFileSync(filename, "utf8")),
    );
    return config.success && config.data.projectId === project.id
      ? "valid"
      : "invalid";
  } catch {
    return "invalid";
  }
}

function initializeConfiguration(project: ProjectLocation): void {
  const { directory, filename } = configPaths(project);
  const state = configurationState(project);
  if (state === "valid") return;
  if (state === "invalid") {
    throw new Error(
      "Review .ctxflow/project.json and its directory permissions. Move an invalid configuration aside and rerun ctxflow init.",
    );
  }
  ensurePrivateDirectory(directory, true);
  const temp = join(directory, `project-${randomUUID()}.tmp`);
  try {
    writeFileSync(
      temp,
      `${JSON.stringify({ version: 1, projectId: project.id }, null, 2)}\n`,
      { flag: "wx", mode: 0o600 },
    );
    // Publish a complete file without replacing any configuration. A second
    // init can safely read the first process's finished file.
    linkSync(temp, filename);
  } catch (error) {
    if (!isFsError(error, "EEXIST") || configurationState(project) !== "valid")
      throw error;
  } finally {
    rmSync(temp, { force: true });
  }
}

export function initializeProject(
  directory: string,
  dataDirectory: string,
): Project {
  const location = locate(directory);
  const store = openStorage(dataDirectory);
  try {
    return store.transaction((tx) => {
      const time = now();
      const project = match(location, tx);
      initializeConfiguration(project);
      const { id, rootPath, name, git } = project;
      const record = { id, rootPath, name, createdAt: time, updatedAt: time };
      const inserted = tx.projects.register(record);
      const existing = tx.projects.get(id);
      if (existing?.rootPath !== rootPath)
        throw new Error(
          "The project identity conflicts with the local registration.",
        );
      if (git) {
        tx.git.bind(id, git.commonDir);
        tx.git.observe(id, git, time);
      }
      if (inserted) {
        new LocalEventBus(tx.events).publish(
          createEvent({
            projectId: project.id,
            sessionId: null,
            eventType: "project.registered",
            payload: { projectId: project.id },
          }),
        );
      }
      return existing;
    });
  } finally {
    store.close();
  }
}

export function withProjectStorage<T>(
  dataDirectory: string,
  work: (storage: Storage) => T,
): T {
  const store = openStorage(dataDirectory, "read");
  try {
    return work(store);
  } finally {
    store.close();
  }
}

export function projectStatus(
  project: ProjectLocation,
  dataDirectory: string,
): ProjectStatus {
  const status: ProjectStatus = {
    project: {
      id: project.id,
      name: project.name,
      rootPath: project.rootPath,
      workingPath: project.workingPath,
      branch: project.git?.headRef?.slice(11) ?? null,
    },
    configuration: configurationState(project),
    dataDirectory,
    database: { state: "missing", cause: "missing" },
    registered: false,
  };
  try {
    const file = databaseFile(dataDirectory);
    const info = statIfPresent(file);
    if (info) {
      // Registration is a fact we can still read when writes are denied.
      // Keep the write-readiness verdict separate from that lookup.
      try {
        withProjectStorage(dataDirectory, (store) => {
          status.database = {
            state: "healthy",
            schemaVersion: store.health().schemaVersion,
          };
          status.registered =
            store.projects.get(project.id)?.rootPath === project.rootPath;
        });
      } catch (error) {
        status.database = { state: "unavailable", cause: storageCause(error) };
      }
      if (!(info.mode & 0o222))
        status.database = { state: "unavailable", cause: "access_denied" };
      else accessSync(file, constants.W_OK | constants.R_OK);
    }
  } catch (error) {
    status.database = { state: "unavailable", cause: storageCause(error) };
  }
  return status;
}
