#!/usr/bin/env node
// @ts-check
import { readFileSync } from "node:fs";
import { searchHookAnswer } from "../../ticket-mode/reviewer-gate/search-hook.ts";

const { code, error } = searchHookAnswer(process.argv[2], readFileSync(0, "utf8"));
if (error !== "") process.stderr.write(`${error}\n`);
process.exitCode = code;
