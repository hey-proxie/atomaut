#!/usr/bin/env node
import { main } from "./interrupt-session-program.ts";

process.exitCode = main(process.argv.slice(2));
