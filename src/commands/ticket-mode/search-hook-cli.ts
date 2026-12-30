#!/usr/bin/env node
// @ts-check
import { readFileSync } from "node:fs";

import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { searchHookAnswer } from "../../ticket-mode/reviewer-gate/refused-calls/search-hook.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut ticket:search-hook <guarded folders as JSON>" });
const { code, error } = searchHookAnswer(process.argv[2], readFileSync(0, "utf8"));
if (error !== "") process.stderr.write(`${error}\n`);
process.exitCode = code;
