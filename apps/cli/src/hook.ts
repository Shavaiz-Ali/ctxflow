import { isAbsolute } from "node:path";
import {
  antigravityContext,
  decodeHook,
  decodeWorkspaceHook,
  type HookProvider,
  type HookTiming,
  promptSubmitOutput,
  providerHookEvents,
  sessionStartOutput,
} from "@ctxflow/core/lifecycle";
import { supportedNode } from "@ctxflow/core/paths";

const profile =
  process.env.CTXFLOW_HOOK_PROFILE === "1"
    ? (Object.create(null) as Record<string, number>)
    : undefined;
const timing: HookTiming | undefined = profile
  ? (stage, value) => {
      profile[stage] = Math.round(value * 100) / 100;
    }
  : undefined;

async function main() {
  timing?.("nodeAndEntryImports", performance.now());
  const [provider, workspace, directory, installation, event] =
    process.argv.slice(2);
  if (!supportedNode()) throw new Error("Unsupported Node major.");
  if (
    !provider ||
    !Object.hasOwn(providerHookEvents, provider) ||
    !workspace ||
    !isAbsolute(workspace) ||
    !directory ||
    !isAbsolute(directory) ||
    !installation ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(installation) ||
    !event
  )
    return;
  const hookProvider = provider as HookProvider;
  const events = providerHookEvents[hookProvider];
  if (!Object.hasOwn(events, event)) return;

  // A stalled pipe or oversized frame cannot keep an agent waiting through
  // its whole hook budget. Payloads and errors never enter diagnostics.
  const waiting = performance.now();
  const deadline = setTimeout(
    () => process.stdin.destroy(new Error("Hook input timed out.")),
    1500,
  ).unref();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const value of process.stdin) {
      const chunk = Buffer.from(value);
      size += chunk.length;
      if (size > 1024 * 1024) throw new Error("Hook input exceeds limit.");
      chunks.push(chunk);
    }
  } finally {
    clearTimeout(deadline);
  }
  timing?.("stdin", performance.now() - waiting);
  const parsing = performance.now();
  const payload: unknown = JSON.parse(
    Buffer.concat(chunks)
      .toString("utf8")
      .replace(/^\uFEFF/u, ""),
  );
  if (
    !payload ||
    typeof payload !== "object" ||
    Reflect.get(
      payload,
      provider === "antigravity" ? "hookEventName" : "hook_event_name",
    ) !== event
  )
    return;
  const delivery =
    hookProvider === "cursor" || hookProvider === "antigravity"
      ? decodeWorkspaceHook(hookProvider, event, payload)
      : decodeHook(hookProvider, events, payload);
  timing?.("payloadParsing", performance.now() - parsing);
  if (!delivery) return;
  const loading = performance.now();
  const { acceptLifecycle, openStorage } = await import("./hook-runtime.js");
  timing?.("runtimeImports", performance.now() - loading);

  const store = openStorage(directory, "existing", timing);
  try {
    const output = acceptLifecycle(
      store,
      provider,
      installation,
      workspace,
      delivery,
      timing,
    );
    if (!output) {
      if (hookProvider === "antigravity") process.stdout.write("{}\n");
      return;
    }
    const formatting = performance.now();
    const message =
      JSON.stringify(
        hookProvider === "cursor"
          ? { additional_context: output.text }
          : hookProvider === "antigravity"
            ? antigravityContext(output.text)
            : event === "SessionStart"
              ? sessionStartOutput(output.text)
              : promptSubmitOutput(output.text),
      ) + "\n";
    timing?.("hostFormat", performance.now() - formatting);
    const writing = performance.now();
    // Only a successful write confirms local transport exposure. A failed
    // write leaves the offer available for the next supported boundary.
    try {
      await new Promise<void>((resolve, reject) => {
        const failed = (error: Error) => reject(error);
        process.stdout.once("error", failed);
        process.stdout.write(message, (error) => {
          if (error) reject(error);
          else {
            process.stdout.off("error", failed);
            resolve();
          }
        });
      });
    } catch (error) {
      output.failed?.();
      throw error;
    }
    timing?.("hostPipe", performance.now() - writing);
    output.confirm();
  } finally {
    store.close();
  }
}

try {
  await main();
} catch {
  process.stderr.write(
    "CtxFlow could not process an agent hook. Check ctxflow integrations and ctxflow capture status.\n",
  );
} finally {
  if (profile)
    process.stderr.write(
      JSON.stringify({
        ctxflowHookProfile: 1,
        milliseconds: profile,
        nodeProcessMs: Math.round(performance.now() * 100) / 100,
        peakRssKiB: process.resourceUsage().maxRSS,
      }) + "\n",
    );
}
