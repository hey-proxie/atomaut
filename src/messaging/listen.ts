#!/usr/bin/env node
import { toolVersionLine } from "../lib/versions/tool-version.ts";
import { main } from "./listen/listen-program.ts";

console.log(toolVersionLine());
process.exitCode = await main({ argv: process.argv.slice(2) });
