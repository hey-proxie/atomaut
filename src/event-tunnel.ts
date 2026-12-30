#!/usr/bin/env node
import { main } from "./event-tunnel/event-tunnel-program.ts";

process.exitCode = await main(process.argv.slice(2));
