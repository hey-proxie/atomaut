#!/usr/bin/env node
import { main } from "./gate-snapshot-read-program.ts";

process.exitCode = main(process.argv.slice(2));
