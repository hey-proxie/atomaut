#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: the one way to move Codex (the CLI and its app-server daemon) and Claude Code together, prove the result with a smoke start, and revert a move that fails
import { main } from "../../agents/agent-tool-update.ts";

await main();
