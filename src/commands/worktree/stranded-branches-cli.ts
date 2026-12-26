#!/usr/bin/env node
import { main } from "../../worktree/stranded-branches.ts";

process.exitCode = main(process.argv.slice(2));
