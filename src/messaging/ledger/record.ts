#!/usr/bin/env node
import { main } from "./record-program.ts";

process.exitCode = await main(process.argv.slice(2));
