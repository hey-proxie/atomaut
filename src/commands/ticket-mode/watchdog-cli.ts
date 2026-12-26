#!/usr/bin/env node
// @ts-check
import { main } from "../../ticket-mode/watchdog.ts";

process.exitCode = await main(process.argv.slice(2));
