#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: mcp -- a stdio MCP server over this machine's board: its status, what needs attention, and its actions, as tools for any AI agent (A11-467)
import { serveFromCommandLine } from "../../mcp/server.ts";

await serveFromCommandLine();
