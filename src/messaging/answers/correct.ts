#!/usr/bin/env node
import { main } from "./correct-program.ts";

process.exitCode = await main(process.argv.slice(2));
