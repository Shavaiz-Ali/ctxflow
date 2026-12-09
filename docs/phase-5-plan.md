# Phase 5 implementation plan

SQLite and the existing TypeScript services are the authority for context writes, migrations, leases, and cursors. The Node and Rust daemons coordinate over local IPC. Phase 4 tests exercise durable replay and the Node transport. The native binaries, real Claude Code session, and an npm installation independent of the workspace still need verification.

1. Check the available toolchains and provider installations. Keep native startup opt-in unless real parity tests pass.
2. Capture a fresh cold-start baseline and add opt-in stage timings. Reduce module loading with a dedicated hook entry route and measure it without caching project context.
3. Harden untrusted capture text and hook failures. Test upgrades, duplicate recovery, and the existing provider boundaries.
4. Build an installable npm tarball that needs no workspace links. Test the public executable, MCP, and generated hooks inside a clean prefix. Stage platform-specific native executables explicitly after CI verifies them. No package publishing is part of this work.
5. Extend diagnostics and the native and packed-install CI gates, then record actual results and limitations.
