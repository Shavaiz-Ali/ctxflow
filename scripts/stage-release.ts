import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const workspace = fileURLToPath(new URL("../", import.meta.url));
const argument = process.argv[2];
if (!argument) throw new Error("Supply a new staging directory.");
const output = resolve(argument);
if (existsSync(output))
  throw new Error("Choose a staging directory that does not already exist.");
const includeNative = process.argv[3] === "--native";
if (process.argv.length > (includeNative ? 4 : 3))
  throw new Error("Use --native to stage the verified local release binary.");

const directories = [
  "apps/cli",
  "apps/daemon",
  "packages/core",
  "packages/storage",
  "packages/sync",
  "packages/context-engine",
  "packages/mcp-server",
  "packages/adapters/claude-code",
  "packages/adapters/codex",
];
type Manifest = {
  name: string;
  version: string;
  engines?: Record<string, string>;
  dependencies?: Record<string, string>;
  exports?: Record<string, { default: string }>;
};
const manifest = (path: string) =>
  JSON.parse(readFileSync(path, "utf8")) as Manifest;
const root = manifest(join(workspace, "package.json"));
const cli = manifest(join(workspace, "apps/cli/package.json"));
if (cli.version !== root.version)
  throw new Error("The CLI and workspace release versions must match.");
const imports: Record<string, string> = {};
const dependencies: Record<string, string> = {};
const modules = new Map<string, string>();

for (const directory of directories) {
  const source = join(workspace, directory);
  const pkg = manifest(join(source, "package.json"));
  // The executable package has no consumers in the internal import map.
  const exports = directory === "apps/cli" ? {} : (pkg.exports ?? {});
  for (const [sub, { default: entry }] of Object.entries(exports)) {
    if (!entry.startsWith("./dist/"))
      throw new Error("Workspace export is outside the compiled tree.");
    const original = pkg.name + (sub === "." ? "" : sub.slice(1));
    const rewritten = original.replace("@ctxflow/", "#ctxflow/");
    modules.set(original, rewritten);
    imports[rewritten] = `./${directory}/${entry.slice(2)}`;
  }
  for (const [name, range] of Object.entries(pkg.dependencies ?? {})) {
    if (range.startsWith("workspace:")) continue;
    const installed = manifest(
      join(source, "node_modules", name, "package.json"),
    ).version;
    if (dependencies[name] && dependencies[name] !== installed)
      throw new Error(`Conflicting installed versions of ${name}.`);
    dependencies[name] = installed;
  }
}

function rewriteModules(filename: string) {
  const code = readFileSync(filename, "utf8");
  const tree = ts.createSourceFile(
    filename,
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const edits: { start: number; end: number; replacement: string }[] = [];
  // Rewrite only import specifiers in the compiled tree. Output text,
  // generated configuration, and strings inside dependencies stay intact.
  function visit(node: ts.Node) {
    const source =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) &&
            node.expression.kind === ts.SyntaxKind.ImportKeyword
          ? node.arguments[0]
          : undefined;
    if (
      source &&
      ts.isStringLiteral(source) &&
      source.text.startsWith("@ctxflow/")
    ) {
      const replacement = modules.get(source.text);
      if (!replacement)
        throw new Error(`Missing package entry for ${source.text}.`);
      edits.push({
        start: source.getStart(),
        end: source.end,
        replacement: JSON.stringify(replacement),
      });
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  let updated = code;
  for (const edit of edits.toReversed())
    updated =
      updated.slice(0, edit.start) + edit.replacement + updated.slice(edit.end);
  return updated;
}

mkdirSync(output, { recursive: true });
for (const directory of directories) {
  const origin = join(workspace, directory, "dist");
  for (const file of readdirSync(origin, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!file.isFile() || !file.name.endsWith(".js")) continue;
    const source = join(file.parentPath, file.name);
    const target = join(output, directory, "dist", relative(origin, source));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, rewriteModules(source), {
      mode: file.name === "bin.js" ? 0o755 : 0o644,
    });
  }
}
if (includeNative) {
  const platform = `${process.platform}-${process.arch}`;
  if (
    ![
      "win32-x64",
      "linux-x64",
      "linux-arm64",
      "darwin-arm64",
      "darwin-x64",
    ].includes(platform)
  )
    throw new Error(`No release layout for ${platform}.`);
  const binary =
    process.platform === "win32" ? "ctxflow-daemon.exe" : "ctxflow-daemon";
  const source = join(workspace, "target", "release", binary);
  if (!existsSync(source) || !statSync(source).isFile())
    throw new Error("Build and verify the native release before staging it.");
  function probe(command: string, args: string[]) {
    const result = spawnSync(command, args, {
      cwd: workspace,
      encoding: "utf8",
      timeout: 15_000,
      windowsHide: true,
    });
    return result.status === 0 ? result.stdout.trim() : null;
  }
  // Running this probe establishes that the binary is executable on the
  // packaging host and that Cargo and npm share the release version.
  if (probe(source, ["--version"]) !== `ctxflow-daemon ${root.version}`)
    throw new Error(
      "The native executable does not match the npm release version.",
    );
  const rustc = probe("rustc", ["-Vv"]);
  if (!rustc) throw new Error("Rust toolchain metadata is unavailable.");
  const commit = probe("git", ["rev-parse", "--verify", "HEAD"]);
  if (
    process.env.GITHUB_ACTIONS === "true" &&
    commit !== process.env.GITHUB_SHA
  )
    throw new Error(
      "The build checkout does not match the GitHub workflow commit.",
    );

  const target = join(output, "native", platform, binary);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  if (process.platform !== "win32") chmodSync(target, 0o755);
  const bytes = readFileSync(target);
  const build = {
    format: 1,
    target: platform,
    version: root.version,
    commit,
    rustc,
    cargoLockSha256: createHash("sha256")
      .update(readFileSync(join(workspace, "Cargo.lock")))
      .digest("hex"),
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  writeFileSync(
    join(dirname(target), "build.json"),
    JSON.stringify(build, null, 2) + "\n",
  );
}
for (const name of ["README.md", "LICENSE", "CHANGELOG.md"])
  copyFileSync(join(workspace, name), join(output, name));
const sorted = (values: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(values).sort(([a], [b]) => a.localeCompare(b)),
  );
writeFileSync(
  join(output, "package.json"),
  JSON.stringify(
    {
      name: cli.name,
      private: true,
      version: root.version,
      description:
        "Local, Git-aware context continuity for Claude Code and Codex",
      license: "Apache-2.0",
      contributors: ["CtxFlow contributors"],
      repository: {
        type: "git",
        url: "git+https://github.com/Shavaiz-Ali/ctxflow.git",
      },
      homepage: "https://github.com/Shavaiz-Ali/ctxflow#readme",
      bugs: { url: "https://github.com/Shavaiz-Ali/ctxflow/issues" },
      keywords: [
        "developer-tools",
        "git",
        "mcp",
        "claude-code",
        "codex",
        "context",
      ],
      type: "module",
      publishConfig: {
        access: "public",
        registry: "https://registry.npmjs.org/",
        ...(root.version.includes("-beta.") ? { tag: "beta" } : {}),
      },
      engines: root.engines,
      bin: {
        ctxflow: "apps/cli/dist/bin.js",
        "ctxflow-mcp": "packages/mcp-server/dist/bin.js",
      },
      imports: sorted(imports),
      dependencies: sorted(dependencies),
      ...(includeNative ? { os: [process.platform], cpu: [process.arch] } : {}),
    },
    null,
    2,
  ) + "\n",
);
console.log(output.split(sep).join("/"));
