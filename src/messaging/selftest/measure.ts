#!/usr/bin/env node
// @ts-check
import { main } from "./measure-program.ts";

process.exitCode = main(process.argv.slice(2));
