import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const [input, output, version, commit] = process.argv.slice(2);
if (!input || !output || !version || !commit || !/^[a-f0-9]{40}$/.test(commit))
  throw new Error(
    "Supply the verified artifact directory, output directory, version and Git SHA.",
  );
const destination = resolve(output);
if (existsSync(destination))
  throw new Error("Choose a new assembly directory.");
const platforms = [
  "linux-x64",
  "linux-arm64",
  "darwin-arm64",
  "darwin-x64",
  "win32-x64",
];
function digest(path: string) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
mkdirSync(destination, { recursive: true });
for (const platform of platforms) {
  const directory = resolve(input, `ctxflow-${platform}`);
  const archive = `getctxflow-cli-${version}.tgz`;
  const lines = readFileSync(join(directory, "SHA256SUMS"), "utf8").split(
    /\r?\n/,
  );
  if (!lines.includes(`${digest(join(directory, archive))}  ${archive}`))
    throw new Error(`Bad archive checksum for ${platform}.`);
  const target = join(destination, platform);
  mkdirSync(target);
  const extract = spawnSync(
    "tar",
    ["-xzf", join(directory, archive), "-C", target],
    { stdio: "inherit" },
  );
  if (extract.status !== 0) throw new Error(`Could not unpack ${platform}.`);
  const native = join(target, "package", "native", platform);
  const build = JSON.parse(readFileSync(join(native, "build.json"), "utf8"));
  const filename =
    platform === "win32-x64" ? "ctxflow-daemon.exe" : "ctxflow-daemon";
  if (
    build.target !== platform ||
    build.version !== version ||
    build.commit !== commit ||
    build.sha256 !== digest(join(native, filename))
  )
    throw new Error(`Mismatched native build metadata for ${platform}.`);
}

// Each input tarball was installed on its own platform in the cited CI run.
// Reuse the same JavaScript package with the five verified target directories.
const candidate = join(destination, "candidate");
cpSync(join(destination, "linux-x64", "package"), candidate, {
  recursive: true,
});
for (const platform of platforms.slice(1))
  cpSync(
    join(destination, platform, "package", "native", platform),
    join(candidate, "native", platform),
    { recursive: true },
  );
const manifestPath = join(candidate, "package.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
if (
  manifest.name !== "@getctxflow/cli" ||
  manifest.version !== version ||
  manifest.private !== true
)
  throw new Error("Unexpected source package manifest.");
delete manifest.os;
delete manifest.cpu;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(candidate);
