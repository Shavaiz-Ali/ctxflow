// The hook loads this entry only after accepting bounded provider input.
// The build consolidates its module graph without bundling the SQLite binary.
export { acceptLifecycle } from "@ctxflow/context-engine";
export { openStorage } from "@ctxflow/storage";
