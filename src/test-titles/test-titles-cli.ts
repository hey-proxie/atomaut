#!/usr/bin/env node
import { readSides, runCli } from "./test-titles-cli-program.ts";

process.exitCode = runCli({ argv: process.argv.slice(2), body: process.env.PR_BODY ?? "", read: readSides, say: (line) => console.log(line) });
