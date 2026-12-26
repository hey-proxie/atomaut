#!/usr/bin/env node
import { printCheck } from "./check-program.ts";

process.exitCode = printCheck(process.argv.slice(2));
