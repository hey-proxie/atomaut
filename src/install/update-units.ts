#!/usr/bin/env node
// @ts-check
import { main } from "./migration/update-units-program.ts";

process.exitCode = await main(process.argv.slice(2));
