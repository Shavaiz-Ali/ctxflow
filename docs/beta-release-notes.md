# CtxFlow v0.2.0-beta.2 — Multi-Agent Integrations Preview

This candidate fixes the publication workflow for the unpublished beta.1 and carries forward the same runtime functionality.

- **Cursor IDE and CLI preview.** CtxFlow configures workspace MCP and documented lifecycle hooks. Separate hook fixtures passed for IDE-style and CLI-style events. Live behavior in either host remains unverified.
- **Google Antigravity preview.** CtxFlow configures workspace MCP and lifecycle hooks. The CLI ACP handshake succeeded and session creation required Google sign-in. Model consumption and IDE delivery remain unverified.
- **T3 Code with Codex.** Real T3 and standalone Codex sessions exchanged a pending task and a return decision on the same branch through explicit MCP calls. Other T3 providers and automatic hook delivery through T3 remain unverified.
- **Claude Code and Codex.** Existing setup, structured capture, and branch-scoped context retrieval remain available. A signed-in Codex model returned a synthetic fact retrieved through MCP. Earlier Claude Code host tests verified delivery with fixture responses. Claude Code was signed out during the latest verification.
- **Setup and diagnostics.** Local status distinguishes managed configuration, host connection, and supported refresh. Bulk setup preserves read-only or malformed provider files.

## Install and upgrade

Use Node.js 24.14 or later in the 24.x series, or Node.js 26. Native Rust support covers Windows x64, Linux x64 and ARM64, and macOS x64 and ARM64.

After publication, run:

```sh
npm install -g @getctxflow/cli@beta
ctxflow --version
ctxflow setup
ctxflow doctor
```

For preflight, install the verified archive with `npm install -g --ignore-scripts ./getctxflow-cli-0.2.0-beta.2.tgz`. The unqualified npm install follows the existing `latest` tag. Upgrading an existing installation reuses its local SQLite database.

CtxFlow stores data locally in unencrypted SQLite. Automatic capture is opt-in and stores filtered activity metadata. Agents can submit structured context through MCP. Approved tools can send retrieved context to your model provider. CtxFlow does not collect raw transcripts by default or operate a context cloud service.

The Windows Rust binary is unsigned. If Windows application control blocks it, stop any running daemon with `ctxflow daemon stop` and use `ctxflow daemon start --node`.

[Verification matrix](https://github.com/Shavaiz-Ali/ctxflow/blob/master/docs/phase-8.1-verification.md) · [Report an issue](https://github.com/Shavaiz-Ali/ctxflow/issues)
