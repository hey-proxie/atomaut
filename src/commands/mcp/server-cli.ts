#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { serveFromCommandLine } from "../../mcp/server.ts";

const code = await exitCodeOf(serveFromCommandLine);
if (code !== 0) process.exit(code);
