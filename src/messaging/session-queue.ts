#!/usr/bin/env node
import { main } from "./session-queue-program.ts";

process.exitCode = await main(process.argv.slice(2));
