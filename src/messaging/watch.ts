#!/usr/bin/env node
import { main } from "./watch-program.ts";

process.exitCode = await main();
