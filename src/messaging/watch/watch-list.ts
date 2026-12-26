#!/usr/bin/env node
import { main } from "./watch-list-program.ts";

process.exitCode = await main(process.argv.slice(2));
