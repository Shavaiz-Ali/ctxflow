import { claudeCodeAdapter } from "@ctxflow/adapter-claude-code";
import { codexAdapter } from "@ctxflow/adapter-codex";
import { antigravityAdapter, cursorAdapter } from "./additional-providers.js";

export const adapters = [
  claudeCodeAdapter,
  codexAdapter,
  cursorAdapter,
  antigravityAdapter,
];
export const providerChoices = adapters
  .map((adapter) => adapter.provider.id)
  .join(", ");

export function findAdapter(provider: string) {
  return adapters.find((adapter) => adapter.provider.id === provider);
}
