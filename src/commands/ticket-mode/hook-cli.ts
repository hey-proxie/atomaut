#!/usr/bin/env node
// @ts-check
import { main, readStdin, sayResult } from "../../ticket-mode/hook.ts";

const result = main(readStdin(), process.argv.slice(2));
process.exit(sayResult(result));
