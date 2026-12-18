import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import {
  confirmsAbsence,
  finish,
  type Release,
  requireMatch,
  type Visibility,
} from "./release-recovery.ts";

const {
  GITHUB_REPOSITORY: repo,
  GITHUB_SHA: commit,
  GITHUB_REF: ref,
  RELEASE_TAG: tag,
  APPROVED_SHA256: approved,
  DIST_TAG: channel = "",
} = process.env;
requireMatch(
  repo === "Shavaiz-Ali/ctxflow" &&
    ref === "refs/heads/master" &&
    commit &&
    /^[a-f0-9]{40}$/.test(commit),
  "release source",
);
requireMatch(tag && /^v\d+\.\d+\.\d+(-beta\.\d+)?$/.test(tag), "release tag");
const version = tag.slice(1);
requireMatch(
  channel === (version.includes("-beta.") ? "beta" : "latest"),
  "npm channel",
);
const filename = `getctxflow-cli-${version}.tgz`;
const archive = "./prepared/" + filename;
const bytes = readFileSync(archive);
const sha256 = (data: Buffer) =>
  createHash("sha256").update(data).digest("hex");
const digest = sha256(bytes);
const integrity = createHash("sha512").update(bytes).digest();
const sums = readFileSync("./prepared/SHA256SUMS");
const title = readFileSync("docs/beta-release-notes.md", "utf8")
  .split("\n")[0]
  ?.replace(/^# /, "");
requireMatch(title?.startsWith(`CtxFlow ${tag} — `) && title, "release notes");
requireMatch(
  digest === approved && sums.toString() === digest + "  " + filename + "\n",
  "approved digest or manifest",
);
const manifest = JSON.parse(
  execFileSync("tar", ["-xOf", archive, "package/package.json"], {
    encoding: "utf8",
  }),
);
const name = "@getctxflow/cli";
requireMatch(
  manifest.name === name && manifest.version === version && !manifest.private,
  "package metadata",
);
const registry = "https://registry.npmjs.org";
const api = "https://api.github.com/repos/" + repo;
const repoUrl = "https://github.com/" + repo;
const workflow = ".github/workflows/release.yml";
// Resolve the verifier shipped with the npm that will perform OIDC publication.
// A missing verifier is a preflight failure, never a reason to skip provenance.
const npmRoot = execFileSync("npm", ["root", "-g"], {
  encoding: "utf8",
}).trim();
const { verify } = createRequire(join(npmRoot, "npm/package.json"))("sigstore");

async function github(path: string) {
  const r = await fetch(api + path, {
    headers: { Authorization: `Bearer ${process.env.GH_TOKEN}` },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error("GitHub read failed: " + r.status);
  return r.json();
}
async function request(url: string) {
  const r = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    cache: "no-store",
  });
  if (!r.ok) throw new Error("Registry read failed: " + r.status);
  return r;
}
async function registryState(): Promise<Visibility> {
  const url = registry + "/@getctxflow%2fcli";
  const pack = await (await request(url)).json();
  requireMatch(
    pack.name === name &&
      pack.versions?.["0.1.0"]?.name === name &&
      typeof pack["dist-tags"]?.latest === "string",
    "unknown package metadata",
  );
  const tagged = pack["dist-tags"][channel];
  if (tagged !== undefined)
    requireMatch(
      typeof tagged === "string" &&
        /^\d+\.\d+\.\d+(-beta\.\d+)?$/.test(tagged) &&
        pack.versions[tagged]?.name === name,
      "channel out of sync",
    );
  if (!Object.hasOwn(pack.versions, version)) {
    const exact = await fetch(url + "/" + version, {
      signal: AbortSignal.timeout(15000),
      redirect: "error",
      cache: "no-store",
    });
    if (
      exact.status === 404 &&
      confirmsAbsence(exact.status, await exact.json(), version) &&
      tagged !== version
    ) {
      // Never submit a lower version to an occupied channel.
      if (tagged)
        requireMatch(
          new Intl.Collator("en", { numeric: true }).compare(tagged, version) <
            0,
          "would move channel backwards",
        );
      return "absent";
    }
    return "pending";
  }
  const item = pack.versions[version];
  const tarball = registry + "/@getctxflow/cli/-/cli-" + version + ".tgz";
  requireMatch(
    item?.name === name &&
      item.version === version &&
      item.dist?.integrity === "sha512-" + integrity.toString("base64") &&
      item.dist.tarball === tarball,
    "npm package or integrity mismatch",
  );
  if (!item.dist.attestations?.url || !item._npmUser?.trustedPublisher)
    return "pending";
  requireMatch(
    item._npmUser.trustedPublisher.id === "github" &&
      item.repository?.url === "git+" + repoUrl + ".git",
    "npm publisher",
  );
  requireMatch(
    sha256(Buffer.from(await (await request(tarball)).arrayBuffer())) ===
      approved,
    "downloaded npm bytes",
  );
  const attestUrl =
    registry + "/-/npm/v1/attestations/@getctxflow%2fcli@" + version;
  requireMatch(
    item.dist.attestations.url === attestUrl,
    "attestation endpoint",
  );
  const { attestations } = await (await request(attestUrl)).json();
  const predicateType = "https://slsa.dev/provenance/v1";
  const bundle = attestations.find(
    (a: { predicateType: string }) => a.predicateType === predicateType,
  )?.bundle;
  if (!bundle) return "pending";
  await verify(bundle, {
    certificateIssuer: "https://token.actions.githubusercontent.com",
    certificateIdentityURI: repoUrl + "/" + workflow + "@" + ref,
  });
  const statement = JSON.parse(
    Buffer.from(bundle.dsseEnvelope.payload, "base64").toString(),
  );
  const def = statement.predicate?.buildDefinition;
  const source = def?.externalParameters?.workflow;
  requireMatch(
    statement.predicateType === predicateType &&
      statement.subject?.length === 1 &&
      statement.subject[0].name === "pkg:npm/%40getctxflow/cli@" + version &&
      statement.subject[0].digest?.sha512 === integrity.toString("hex") &&
      source?.repository === repoUrl &&
      source.path === workflow &&
      source.ref === ref &&
      def.resolvedDependencies?.some(
        (dep: { uri: string; digest: { gitCommit: string } }) =>
          dep.uri === "git+" + repoUrl + "@" + ref &&
          dep.digest.gitCommit === commit,
      ),
    "npm provenance",
  );
  if (tagged === version) return "verified";
  // A verified older release can finish its GitHub work without retagging.
  return tagged &&
    pack.versions[tagged] &&
    new Intl.Collator("en", { numeric: true }).compare(tagged, version) > 0
    ? "verified"
    : "pending";
}

await finish(
  {
    tag,
    commit,
    title,
    assets: { [filename]: digest, SHA256SUMS: sha256(sums) },
  },
  {
    async tagCommit() {
      const reference = await github("/git/ref/tags/" + tag);
      requireMatch(reference.object.type === "tag", "expected annotated tag");
      const annotated = await github("/git/tags/" + reference.object.sha);
      requireMatch(
        annotated.tag === tag && annotated.object.type === "commit",
        "unexpected tag identity",
      );
      return annotated.object.sha;
    },
    registry: registryState,
    async github() {
      // Include drafts. A failed or ambiguous list must never mean absence.
      for (let page = 1; page <= 50; page++) {
        const list: Release[] = await github(
          "/releases?per_page=100&page=" + page,
        );
        requireMatch(Array.isArray(list), "release list");
        const found = list.find((r) => r.tag_name === tag);
        if (found || list.length < 100) return found;
      }
      throw new Error("Cannot establish release absence");
    },
    publish() {
      execFileSync(
        "npm",
        [
          "publish",
          archive,
          "--ignore-scripts",
          "--registry",
          registry,
          "--access",
          "public",
          "--tag",
          channel,
          "--provenance",
          // The registry PUT can succeed even when its response is lost.
          // Only the read-only reconciliation loop may retry requests.
          "--fetch-retries=0",
        ],
        { stdio: "inherit", timeout: 180000 },
      );
    },
    create() {
      execFileSync(
        "gh",
        [
          "release",
          "create",
          tag,
          "--repo",
          repo,
          "--verify-tag",
          "--prerelease",
          "--latest=false",
          "--title",
          title,
          "--notes-file",
          "docs/beta-release-notes.md",
        ],
        { stdio: "inherit" },
      );
    },
    upload(asset) {
      execFileSync(
        "gh",
        ["release", "upload", tag, "prepared/" + asset, "--repo", repo],
        { stdio: "inherit" },
      );
    },
    wait: async (ms) => {
      await wait(ms);
    },
  },
  process.env.GITHUB_RUN_ATTEMPT === "1" &&
    process.env.FINALIZE_ONLY === "false",
);
