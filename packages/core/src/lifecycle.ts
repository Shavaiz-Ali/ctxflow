import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";

export const lifecycleKinds = [
  "session.start",
  "session.resume",
  "session.end",
  "turn.start",
  "turn.complete",
  "tool.complete",
  "context.before_compaction",
  "context.after_compaction",
] as const;
export type LifecycleKind = (typeof lifecycleKinds)[number];

/** Opt-in hook diagnostics contain only a fixed stage name and duration. */
export type HookTiming = (stage: string, milliseconds: number) => void;

const commonEvents = {
  SessionStart: "session.start",
  SessionEnd: "session.end",
  UserPromptSubmit: "turn.start",
  Stop: "turn.complete",
  PostToolUse: "tool.complete",
  PreCompact: "context.before_compaction",
  PostCompact: "context.after_compaction",
} satisfies Record<string, LifecycleKind>;

export const providerHookEvents = {
  codex: commonEvents,
  "claude-code": { ...commonEvents, PostToolUseFailure: "tool.complete" },
  cursor: {
    sessionStart: "session.start",
    sessionEnd: "session.end",
    stop: "turn.complete",
  },
  antigravity: {
    SessionStart: "session.start",
    PreInvocation: "turn.start",
    Stop: "turn.complete",
  },
} satisfies Record<string, Record<string, LifecycleKind>>;

export type HookProvider = keyof typeof providerHookEvents;

export const hookFactSchema = z.strictObject({
  operation: z.enum(["edit", "test", "build", "git_status", "tool"]),
  outcome: z.enum(["succeeded", "failed", "unconfirmed"]),
  files: z.array(z.string().min(1).max(240)).max(12),
});
export type HookFact = z.infer<typeof hookFactSchema>;
export interface LifecycleDelivery {
  type: LifecycleKind;
  externalSessionId: string;
  cwd: string;
  sourceKey: string | null;
  timestamp: string | null;
  fact: HookFact | null;
}

export interface HookAdapter {
  file: readonly string[];
  layout?: "cursor" | "antigravity";
  events: Readonly<Record<string, LifecycleKind>>;
  toolMatcher: string;
  command(executable: string, args: string[]): Record<string, unknown>;
  decode(input: unknown): LifecycleDelivery | null;
  startupContext(text: string): Record<string, unknown>;
  refreshContext(text: string): Record<string, unknown>;
}

const externalId = z.string().regex(/^[\w-]{1,128}$/);
const workspacePaths = z.array(z.string().min(1).max(4096)).length(1);
const cursorEnvelope = z.object({
  conversation_id: externalId,
  hook_event_name: z.string().max(64),
  workspace_roots: workspacePaths,
  generation_id: externalId.optional().catch(undefined),
  parent_agent_id: z.unknown().optional(),
});
const antigravityEnvelope = z.object({
  conversationId: externalId,
  hookEventName: z.string().max(64),
  workspacePaths,
  cwd: z.string().min(1).max(4096),
});

export function decodeWorkspaceHook(
  provider: "cursor" | "antigravity",
  event: string,
  input: unknown,
): LifecycleDelivery | null {
  const events: Readonly<Record<string, LifecycleKind>> =
    providerHookEvents[provider];
  if (!Object.hasOwn(events, event)) return null;
  const type = events[event];
  if (!type) return null;
  // Multi-root windows have no unambiguous project for an automatic handoff.
  // Never read prompts, transcript paths, tool arguments, or user identities.
  if (provider === "cursor") {
    const payload = cursorEnvelope.safeParse(input);
    if (
      !payload.success ||
      payload.data.hook_event_name !== event ||
      payload.data.parent_agent_id
    )
      return null;
    const root = payload.data.workspace_roots[0];
    if (!root) return null;
    const cwd =
      process.platform === "win32"
        ? root.replace(/^\/(?=[a-z]:\/)/i, "")
        : root;
    if (!isAbsolute(cwd)) return null;
    return {
      type,
      cwd,
      externalSessionId: payload.data.conversation_id,
      sourceKey:
        event === "stop" && payload.data.generation_id
          ? `generation:${payload.data.generation_id}`
          : null,
      timestamp: null,
      fact: null,
    };
  }
  const payload = antigravityEnvelope.safeParse(input);
  if (!payload.success || payload.data.hookEventName !== event) return null;
  const { cwd, workspacePaths: roots, conversationId } = payload.data;
  const root = roots[0];
  if (!root || !isAbsolute(root) || !isAbsolute(cwd)) return null;
  const within = relative(root, cwd);
  if (isAbsolute(within) || within === ".." || within.startsWith(`..${sep}`))
    return null;
  return {
    type,
    cwd,
    externalSessionId: conversationId,
    sourceKey: null,
    timestamp: null,
    fact: null,
  };
}

export function antigravityContext(text: string) {
  return { injectSteps: [{ systemMessage: { systemMessage: text } }] };
}

const hookEnvelope = z.object({
  session_id: z.string().regex(/^[\w-]{1,128}$/),
  cwd: z.string().min(1).max(4096),
  hook_event_name: z.string().max(64),
  source: z.string().max(32).optional().catch(undefined),
  tool_name: z.string().max(128).optional().catch(undefined),
  tool_use_id: z.string().max(512).optional().catch(undefined),
  turn_id: z.string().max(512).optional().catch(undefined),
  timestamp: z.iso.datetime().optional().catch(undefined),
  stop_hook_active: z.boolean().optional().catch(undefined),
  tool_input: z.unknown().optional(),
  tool_response: z.unknown().optional(),
});
type Envelope = z.infer<typeof hookEnvelope>;

// Patterns cover common high-signal credentials. No payload field or file is
// scanned for extraction. These checks only reject candidate metadata/text.
const sensitive =
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{15,}|github_pat_[\w]{15,}|(?:glpat-|npm_|pypi-|AIza)[\w-]{15,}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[\w-]{12,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,})\b|\bbearer\s+[\w./+=-]{12,}|\b(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|secret|authorization|client[_ -]?secret)\s*[:=]\s*["']?(?:bearer\s+)?[^\s"',;]{4,}/i;
export function hasSensitiveValue(value: string): boolean {
  return sensitive.test(value);
}

export function permittedPath(root: string, value: string): string | null {
  if (
    !value ||
    value.length > 4096 ||
    /[\p{Cc}\p{Cf}]/u.test(value) ||
    hasSensitiveValue(value)
  )
    return null;
  const path = relative(root, resolve(root, value)).split(sep).join("/");
  if (
    !path ||
    path.length > 240 ||
    path === ".." ||
    path.startsWith("../") ||
    isAbsolute(path)
  )
    return null;
  if (
    path
      .split("/")
      .some(
        (part) =>
          /^(?:\.git|\.ctxflow|\.ssh|\.aws|\.gnupg|\.kube|\.env(?:\..*)?|\.npmrc|\.netrc|package-lock\.json|node_modules|\.venv|\.cache|dist|build|target|out|coverage|vendor|credentials?(?:\..*)?|secrets?(?:\..*)?|id_(?:rsa|ed25519|ecdsa)(?:\..*)?)$/i.test(
            part,
          ) ||
          /\.(?:pem|key|p12|pfx|keystore|map|lock|sqlite|db|min\.js|generated\.[^./]+)$/i.test(
            part,
          ) ||
          /(?:^|[._-])(?:secret|credential|private[_-]?key|password)(?:[._-]|$)/i.test(
            part,
          ),
      )
  )
    return null;
  return path;
}
function property(value: unknown, name: string): unknown {
  return value && typeof value === "object" && Object.hasOwn(value, name)
    ? Reflect.get(value, name)
    : undefined;
}

function fact(
  input: Envelope,
  provider: "claude-code" | "codex",
): HookFact | null {
  const tool = input.tool_name;
  const command = property(input.tool_input, "command");
  const path = property(input.tool_input, "file_path");
  const failed = input.hook_event_name === "PostToolUseFailure";
  if (
    provider === "claude-code" &&
    (tool === "Write" || tool === "Edit" || tool === "MultiEdit")
  ) {
    const files =
      typeof path === "string"
        ? [permittedPath(input.cwd, path)].filter(
            (value): value is string => !!value,
          )
        : [];
    return files.length
      ? { operation: "edit", outcome: failed ? "failed" : "succeeded", files }
      : null;
  }
  if (
    provider === "codex" &&
    tool === "apply_patch" &&
    typeof command === "string"
  ) {
    // Only patch headers are used. Diff hunks and model-facing responses are
    // never persisted. A patch response alone is not proof of the disk state.
    const files = new Set<string>();
    for (const line of command.split(/\r?\n/)) {
      const header =
        /^\*\*\* (?:Update File|Add File|Delete File|Move to): (.+)$/.exec(
          line,
        );
      const file = header?.[1] && permittedPath(input.cwd, header[1]);
      if (file) files.add(file);
      if (files.size >= 12) break;
    }
    return files.size
      ? { operation: "edit", outcome: "unconfirmed", files: [...files].sort() }
      : null;
  }
  if ((tool !== "Bash" && tool !== "PowerShell") || typeof command !== "string")
    return null;
  const value = command.trim();
  let operation: HookFact["operation"];
  if (
    /^(?:(?:pnpm|npm|yarn|bun) (?:run )?test|cargo test|pytest|node --test|vitest run)$/.test(
      value,
    )
  )
    operation = "test";
  else if (
    /^(?:(?:pnpm|npm|yarn|bun) (?:run )?build|cargo build|tsc)$/.test(value)
  )
    operation = "build";
  else if (/^git status(?: --(?:short|porcelain))?$/.test(value))
    operation = "git_status";
  else return null;
  const status =
    property(input.tool_response, "exit_code") ??
    property(input.tool_response, "exitCode");
  const outcome =
    failed ||
    (typeof status === "number" && Number.isInteger(status) && status !== 0)
      ? "failed"
      : status === 0
        ? "succeeded"
        : "unconfirmed";
  return { operation, outcome, files: [] };
}

export function decodeHook(
  provider: "claude-code" | "codex",
  events: Readonly<Record<string, LifecycleKind>>,
  payload: unknown,
): LifecycleDelivery | null {
  const parsed = hookEnvelope.safeParse(payload);
  if (
    !parsed.success ||
    !isAbsolute(parsed.data.cwd) ||
    hasSensitiveValue(parsed.data.session_id)
  )
    return null;
  const input = parsed.data;
  let type = Object.hasOwn(events, input.hook_event_name)
    ? events[input.hook_event_name]
    : undefined;
  if (!type || (type === "turn.complete" && input.stop_hook_active))
    return null;
  if (
    type === "session.start" &&
    ["resume", "compact"].includes(input.source ?? "")
  )
    type = "session.resume";
  const tool = type === "tool.complete" ? fact(input, provider) : null;
  if (type === "tool.complete" && !tool) return null;
  const nativeId =
    type === "tool.complete"
      ? input.tool_use_id
      : type === "turn.start" || type === "turn.complete"
        ? input.turn_id
        : undefined;
  return {
    type,
    externalSessionId: input.session_id,
    cwd: input.cwd,
    timestamp: input.timestamp ? new Date(input.timestamp).toISOString() : null,
    sourceKey: nativeId
      ? createHash("sha256").update(nativeId).digest("hex")
      : null,
    fact: tool,
  };
}

export function promptSubmitOutput(text: string) {
  return {
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: text,
    },
  };
}

export function sessionStartOutput(text: string) {
  return {
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: text,
    },
  };
}
