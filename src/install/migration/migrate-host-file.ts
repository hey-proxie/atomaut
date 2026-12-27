#!/usr/bin/env node
// @ts-check
import { main } from "./migrate-host-file-program.ts";

process.exitCode = await main();
