#!/usr/bin/env node
// @ts-check
import { fromCommandLine } from "../../ticket-mode/guidance/command.ts";

await fromCommandLine(process.argv.slice(2));
