#!/usr/bin/env node
import { printChangedFiles } from "../../lib/git/print-changed-files.ts";
import { exitCodeOf } from "../../lib/processes/command-end.ts";

process.exitCode = await exitCodeOf(() => printChangedFiles(process.argv.slice(2)));
