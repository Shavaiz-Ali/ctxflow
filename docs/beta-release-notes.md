# CtxFlow v0.1.0 beta

- Guided setup supports Claude Code and Codex with separate approval for project configuration and automatic capture.
- Startup context prioritizes branch constraints and active tasks, preserves source references, and marks evidence from earlier commits.
- A redacted doctor report includes runtime, storage, integration, and delivery status without private paths or saved text.
- Verified native packages select Rust and support explicit Node rollback.

The private candidate supports Claude Code and Codex with Node.js 24.14 or newer in the 24 line, or Node.js 26. Verified native targets are Windows x64, Linux x64 and ARM64, and macOS Intel and Apple silicon. Install the candidate with `npm install -g --ignore-scripts ./ctxflow-cli-0.1.0.tgz`, then run `ctxflow setup` and `ctxflow doctor`. The intended registry command after publication is `npm install -g @ctxflow/cli`.

The beta stores data in local plaintext SQLite. Hooks record filtered activity metadata, and agents can submit structured decisions, tasks and checkpoints through MCP. The beta restores bounded, recorded context. Provider trust prompts and runtime support determine when hosts accept it.

Verified native packages select Rust. Windows devices that require an approved publisher signature can run `ctxflow daemon start --node`. The Windows executable in the current candidate is unsigned.

For help, open a GitHub issue and attach the output of `ctxflow doctor --report` after reviewing it. Use the repository security policy for suspected vulnerabilities.
