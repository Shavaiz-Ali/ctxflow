import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const [archive, info, version, commit] = process.argv.slice(2);
if (!archive || !info || !version) {
  throw new Error(
    "Supply an npm archive, npm pack JSON, and expected version.",
  );
}
const repository = "https://github.com/Shavaiz-Ali/ctxflow";
const nativeTargets = [
  "linux-x64",
  "linux-arm64",
  "darwin-x64",
  "darwin-arm64",
  "win32-x64",
];
const filesRequired = ["README.md", "LICENSE", "CHANGELOG.md", "package.json"];
const commands = {
  ctxflow: "apps/cli/dist/bin.js",
  "ctxflow-mcp": "packages/mcp-server/dist/bin.js",
};

function readEntry(path: string) {
  return execFileSync("tar", ["-xOf", archive, `package/${path}`], {
    maxBuffer: 64 * 1024 * 1024,
  });
}

const manifest = JSON.parse(readEntry("package.json").toString("utf8"));
const [pack] = JSON.parse(readFileSync(info, "utf8")) as [
  {
    name: string;
    version: string;
    filename: string;
    integrity: string;
    files: { path: string; mode: number }[];
  },
];
const integrity = createHash("sha512")
  .update(readFileSync(archive))
  .digest("base64");

if (
  manifest.name !== "@getctxflow/cli" ||
  manifest.version !== version ||
  manifest.private !== undefined ||
  manifest.publishConfig?.access !== "public" ||
  manifest.publishConfig?.registry !== "https://registry.npmjs.org/" ||
  manifest.publishConfig?.tag !==
    (version.includes("-beta.") ? "beta" : undefined) ||
  manifest.license !== "Apache-2.0" ||
  manifest.repository?.url !== `git+${repository}.git` ||
  manifest.homepage !== `${repository}#readme` ||
  manifest.bugs?.url !== `${repository}/issues` ||
  manifest.type !== "module" ||
  manifest.engines?.node !== "^24.14.0 || ^26.0.0" ||
  manifest.os ||
  manifest.cpu ||
  manifest.scripts ||
  pack.name !== manifest.name ||
  pack.version !== version ||
  pack.filename !== basename(archive) ||
  pack.integrity !== `sha512-${integrity}`
)
  throw new Error(
    "Unexpected universal package metadata or archive integrity.",
  );

const files = new Map(pack.files.map(({ path, mode }) => [path, mode]));
const contents = execFileSync("tar", ["-tf", archive], { encoding: "utf8" })
  .trim()
  .split(/\r?\n/);
if (
  contents.length !== files.size ||
  contents.some(
    (path) => !path.startsWith("package/") || !files.has(path.slice(8)),
  )
) {
  throw new Error("The archive entries do not match the npm pack manifest.");
}
for (const [command, file] of Object.entries(commands)) {
  if (manifest.bin?.[command] !== file || !((files.get(file) ?? 0) & 0o111)) {
    throw new Error(`Missing executable npm entry point for ${command}.`);
  }
  filesRequired.push(file);
}
for (const target of nativeTargets) {
  const base = `native/${target}`;
  const binary = `${base}/ctxflow-daemon${target === "win32-x64" ? ".exe" : ""}`;
  const buildPath = `${base}/build.json`;
  const build = JSON.parse(readEntry(buildPath).toString("utf8"));
  const bytes = readEntry(binary);
  if (
    build.target !== target ||
    build.version !== version ||
    (commit !== undefined && build.commit !== commit) ||
    build.size !== bytes.length ||
    build.sha256 !== createHash("sha256").update(bytes).digest("hex") ||
    (target !== "win32-x64" && !((files.get(binary) ?? 0) & 0o111))
  ) {
    throw new Error(
      `The archived native daemon for ${target} failed validation.`,
    );
  }
  filesRequired.push(buildPath, binary);
}

// Allow only the compiled payload and explicitly listed release metadata.
const compiled =
  /^(?:apps\/(?:cli|daemon)|packages\/(?:core|storage|sync|context-engine|mcp-server|adapters\/(?:claude-code|codex)))\/dist\/[a-zA-Z0-9_/-]+\.js$/;
for (const path of files.keys()) {
  if (!filesRequired.includes(path) && !compiled.test(path)) {
    throw new Error(`Unexpected npm package entry: ${path}`);
  }
}
if (filesRequired.some((path) => !files.has(path))) {
  throw new Error("A required release file is missing from the archive.");
}
console.log(
  `Verified ${pack.name}@${version}, ${files.size} files, and ${nativeTargets.length} native targets.`,
);
