#!/usr/bin/env node
import { main } from "./pair-program.ts";

process.exitCode = await main(process.argv.slice(2));
