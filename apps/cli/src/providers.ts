import { claudeCodeAdapter } from "@ctxflow/adapter-claude-code";
import { codexAdapter } from "@ctxflow/adapter-codex";

export const adapters = [claudeCodeAdapter, codexAdapter];

export function findAdapter(provider: string) {
  return adapters.find((adapter) => adapter.provider.id === provider);
}
