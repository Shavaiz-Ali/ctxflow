import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { cliPath, fixture } from "./fixture.js";

function workspace() {
  const f = fixture();
  const run = (args: string[], preload?: string) => {
    const result = spawnSync(
      process.execPath,
      [...(preload ? ["--require", preload] : []), cliPath, ...args],
      {
        cwd: f.project,
        env: f.env,
        encoding: "utf8",
        timeout: 15000,
        windowsHide: true,
      },
    );
    if (result.error) throw result.error;
    return result;
  };
  const cli = (...args: string[]) => {
    const r = run(args);
    expect(r.status, r.stderr).toBe(0);
    return r.stdout;
  };
  const state = () => JSON.parse(cli("integrations", "--json")).providers[0];
  return {
    ...f,
    run,
    cli,
    state,
    hooks: join(f.project, ".claude/settings.local.json"),
    mcp: join(f.project, ".mcp.json"),
  };
}
const connect = ["connect", "claude-code", "--yes"];
const disconnect = ["disconnect", "claude-code", "--yes"];
it("keeps edited hooks and servers disabled and recoverable until cleanup finishes", () => {
  const f = workspace();
  try {
    f.cli("setup", "--agent", "claude-code", "--yes", "--capture");
    const config = JSON.parse(readFileSync(f.hooks, "utf8"));
    const hook = config.hooks.SessionStart[0].hooks[0];
    hook.timeout = 987;
    config.permissions = { extra: "synthetic-private-987" };
    writeFileSync(f.hooks, JSON.stringify(config));
    const mcp = JSON.parse(readFileSync(f.mcp, "utf8"));
    mcp.mcpServers.ctxflow.args.push("synthetic-private-987");
    mcp.mcpServers.other = { command: "other" };
    writeFileSync(f.mcp, JSON.stringify(mcp));
    const result = f.run(disconnect);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Partial cleanup");
    expect(result.stdout).not.toContain("Integration disconnected");
    expect(result.stdout + result.stderr).not.toContain(
      "synthetic-private-987",
    );
    expect(f.state()).toMatchObject({
      status: "pending",
      cause: "cleanup_pending",
    });
    expect(
      JSON.parse(readFileSync(f.hooks, "utf8")).hooks.SessionStart[0].hooks[0],
    ).toEqual(hook);
    expect(JSON.parse(readFileSync(f.mcp, "utf8"))).toEqual(mcp);
    const response = spawnSync(hook.command, hook.args, {
      cwd: f.project,
      env: f.env,
      encoding: "utf8",
      input: JSON.stringify({
        cwd: f.project,
        session_id: "residual",
        hook_event_name: "SessionStart",
        source: "startup",
      }),
      timeout: 8000,
    });
    expect(response.status).toBe(0);
    expect(response.stdout.trim()).toBe("");
    expect(JSON.parse(f.cli("records", "--json"))).toEqual([]);
    expect(f.run(connect).status).toBe(1);
    delete mcp.mcpServers.ctxflow;
    writeFileSync(f.mcp, JSON.stringify(mcp));
    writeFileSync(f.hooks, JSON.stringify({ permissions: config.permissions }));
    f.cli(...disconnect);
    f.cli(...disconnect);
    expect(f.state().status).toBe("disconnected");
    expect(JSON.parse(readFileSync(f.mcp, "utf8"))).toEqual(mcp);
  } finally {
    f.clean();
  }
}, 60000);

// Intercept only the isolated child process. Exiting without unwinding
// simulates failure after the pending commit, between writes or before ready.
it.each([0, 1, 2])(
  "recovers after %i managed writes or removals",
  (count) => {
    const f = workspace();
    try {
      f.cli("init");
      f.cli("capture", "decision", "Keep prior history");
      for (const operation of [connect, disconnect]) {
        const preload = join(f.base, "interrupt.cjs");
        writeFileSync(
          preload,
          `
const fs=require("node:fs");
let n=0;
for(const name of ["renameSync","rmSync"]){
 const real=fs[name];
 fs[name]=function(...args){
 const file=args[name==="renameSync"?1:0];
 if(!/(settings\\.local\\.json|\\.mcp\\.json)$/.test(file))return real(...args);
 if(${count}===0)process.exit(89);
 const result=real(...args);
 if(++n===${count})process.exit(89);
 return result;
 };
}
require("node:module").syncBuiltinESMExports();
`,
        );
        expect(f.run(operation, preload).status).toBe(89);
        expect(f.state().status).toBe("pending");
        f.cli(...operation);
        f.cli(...operation);
        if (operation === connect)
          expect(
            JSON.parse(readFileSync(f.hooks, "utf8")).hooks.SessionStart,
          ).toHaveLength(1);
        else expect(existsSync(f.hooks)).toBe(false);
      }
      expect(f.cli("context", "--json")).toContain("Keep prior history");
    } finally {
      f.clean();
    }
  },
  60000,
);

it("preserves a concurrent edit on rollback and refuses unsafe paths", () => {
  const f = workspace();
  try {
    f.cli("init");
    const preload = join(f.base, "race.cjs");
    writeFileSync(
      preload,
      `
const fs=require("node:fs"),real=fs.renameSync;
fs.renameSync=function(src,dst){
 if(dst.endsWith(".mcp.json")){
 fs.writeFileSync(".claude/settings.local.json",'{"custom":true}');
 throw Object.assign(new Error("synthetic-private-987"),{code:"EACCES"});
 }
 return real(src,dst)
};
require("node:module").syncBuiltinESMExports();`,
    );
    const failed = f.run(connect, preload);
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("Incomplete rollback");
    expect(failed.stderr).not.toContain("synthetic-private-987");
    expect(f.state().status).toBe("pending");
    expect(readFileSync(f.hooks, "utf8")).toBe('{"custom":true}');
    mkdirSync(f.mcp);
    expect(f.run(connect).status).toBe(1);
    rmSync(f.mcp, { recursive: true });
    if (process.platform !== "win32") {
      symlinkSync(f.hooks, f.mcp);
      expect(f.run(connect).status).toBe(1);
      rmSync(f.mcp);
    }
    f.cli(...connect);
    f.cli(...disconnect);
    expect(JSON.parse(readFileSync(f.hooks, "utf8"))).toEqual({ custom: true });
  } finally {
    f.clean();
  }
}, 45000);

it("revalidates the preview before replacing a file and preserves matching unowned MCP", () => {
  const f = workspace();
  try {
    f.cli("init");
    const original = JSON.parse(
      f.cli("agent", "config", "claude-code", "--json"),
    ).contents;
    writeFileSync(f.mcp, original);
    f.cli(...connect);
    f.cli(...disconnect);
    expect(readFileSync(f.mcp, "utf8")).toBe(original);
    rmSync(f.mcp);
    const preload = join(f.base, "race.cjs");
    writeFileSync(
      preload,
      `
 const fs=require("node:fs"),real=fs.writeFileSync;
 fs.writeFileSync=function(file,...args){
 if(String(file).endsWith(".tmp"))real(".mcp.json",'{"external":true}');
 return real(file,...args)
 };
 require("node:module").syncBuiltinESMExports();`,
    );
    const result = f.run(connect, preload);
    expect(result.status).toBe(1);
    expect(readFileSync(f.mcp, "utf8")).toBe('{"external":true}');
    expect(f.state().status).toBe("pending");
    f.cli(...connect);
    f.cli(...disconnect);
    expect(JSON.parse(readFileSync(f.mcp, "utf8"))).toEqual({ external: true });
  } finally {
    f.clean();
  }
}, 60000);
