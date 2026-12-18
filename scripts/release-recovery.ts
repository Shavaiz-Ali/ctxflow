// The release orchestrator gets one publish opportunity. Only reads are
// retried. A timeout can mean the registry already accepted the bytes.
export type Visibility = "absent" | "verified" | "pending";
export type Release = {
  tag_name: string;
  name: string;
  prerelease: boolean;
  draft: boolean;
  assets: { name: string; digest: string; state: string }[];
};
export type Candidate = {
  tag: string;
  commit: string;
  title: string;
  assets: Record<string, string>;
};
export type Operations = {
  tagCommit(): Promise<string>;
  registry(): Promise<Visibility>;
  github(): Promise<Release | undefined>;
  publish(): void;
  create(): void;
  upload(name: string): void;
  wait(ms: number): Promise<void>;
};
export class Conflict extends Error {}
export function requireMatch(value: unknown, detail: string): asserts value {
  if (!value) throw new Conflict("Blocked: " + detail);
}
// The protected job has no workspace dependencies. Accept only the stable
// and beta.N SemVer forms supported by this workflow, failing closed for
// any other channel value. BigInt keeps numeric identifiers exact.
function releaseParts(version: string) {
  const parts =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.(0|[1-9]\d*))?$/.exec(
      version,
    );
  requireMatch(parts, "unsupported release version");
  return parts.slice(1);
}

function compareVersions(left: string, right: string) {
  const a = releaseParts(left);
  const b = releaseParts(right);
  for (let i = 0; i < a.length; i++) {
    const x = a[i],
      y = b[i];
    if (x === y) continue;
    // A stable release outranks every prerelease of the same core.
    if (x === undefined) return 1;
    if (y === undefined) return -1;
    return BigInt(x) < BigInt(y) ? -1 : 1;
  }
  return 0;
}

export function channelVisibility(
  version: string,
  tagged: string | undefined,
  state: "absent" | "verified",
): Visibility {
  if (tagged === undefined) {
    releaseParts(version);
    return state === "absent" ? "absent" : "pending";
  }
  const order = compareVersions(tagged, version);
  if (state === "absent") {
    requireMatch(order < 0, "would overwrite or move channel backwards");
    return "absent";
  }
  // A signed older version may finish missing GitHub work. An older
  // channel after acceptance means registry propagation is still pending.
  return order >= 0 ? "verified" : "pending";
}

export function missingAssets(candidate: Candidate, release: Release) {
  requireMatch(
    release.tag_name === candidate.tag &&
      release.name === candidate.title &&
      release.prerelease === true &&
      release.draft === false,
    "unexpected release identity",
  );
  const missing = new Set(Object.keys(candidate.assets));
  for (const asset of release.assets) {
    requireMatch(
      missing.delete(asset.name) &&
        asset.state === "uploaded" &&
        asset.digest === "sha256:" + candidate.assets[asset.name],
      "unexpected or conflicting GitHub asset",
    );
  }
  return [...missing];
}

export async function finish(
  candidate: Candidate,
  io: Operations,
  allowPublish: boolean,
) {
  const guard = async () =>
    requireMatch(
      (await io.tagCommit()) === candidate.commit,
      "annotated tag target changed",
    );
  const retry =
    "Re-run only the protected publish job on this run with its retained artifact. Reruns verify only and never submit to npm.";
  await guard();
  const previous = await io.github();
  if (previous) missingAssets(candidate, previous);
  let requested = false;
  let observed = false;
  let state = "registry unknown";
  for (let attempt = 0; attempt < 9; attempt++) {
    if (attempt) await io.wait(Math.min(2000 * 2 ** (attempt - 1), 30000));
    let visible: Visibility;
    try {
      visible = await io.registry();
    } catch (error) {
      if (error instanceof Conflict) throw error;
      continue;
    }
    if (visible === "verified") {
      state = "npm accepted";
      break;
    }
    if (visible === "pending") {
      observed = true;
      state = "registry verification pending";
    } else if (visible === "absent" && !requested && !observed) {
      state = "package absent";
      // Never convert an earlier unknown response into permission to write.
      if (allowPublish && !previous && attempt === 0) {
        await guard();
        requested = true;
        state = "registry verification pending after ambiguous publish";
        try {
          io.publish();
          state = "npm accepted, registry verification pending";
        } catch {
          console.warn(
            "Publish outcome uncertain. Checking registry without resubmitting.",
          );
        }
      }
    }
  }
  if (state !== "npm accepted")
    throw new Error(
      state +
        ". " +
        retry +
        " If an initial submission is needed, confirm absence separately before a fresh approval.",
    );
  console.log(state);
  try {
    await guard();
    if (!previous) io.create();
    const current = await io.github();
    if (!current) throw new Error("Release not visible");
    for (const name of missingAssets(candidate, current)) {
      await guard();
      io.upload(name);
    }
    const final = await io.github();
    if (!final || missingAssets(candidate, final).length)
      throw new Error("Assets not yet visible");
    await guard();
    console.log("Complete: verified npm and GitHub prerelease assets.");
  } catch (error) {
    if (error instanceof Conflict) throw error;
    throw new Error("npm accepted, GitHub finalization pending. " + retry);
  }
}

// Require the exact public npm version-absence response in addition to
// checking the full package index. Proxies and authentication failures
// can also return 404, so status alone cannot authorize a submission.
export function confirmsAbsence(
  status: number,
  body: unknown,
  version: string,
) {
  return status === 404 && body === `version not found: ${version}`;
}
