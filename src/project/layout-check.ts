#!/usr/bin/env node
import { main } from "./layout-check-program.ts";

process.exitCode = main(process.argv[2] ?? process.cwd());
