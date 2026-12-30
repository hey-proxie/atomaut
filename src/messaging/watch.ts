#!/usr/bin/env node
import { main } from "./watch/watch-program.ts";

process.exitCode = await main();
