#!/usr/bin/env node
import { main } from "../../flags/machinery-flag.ts";

process.exitCode = main(process.argv.slice(2));
