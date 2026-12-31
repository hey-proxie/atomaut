#!/usr/bin/env node
import { exitCodeOf } from "../lib/processes/command-end.ts";
import { main } from "./mark-primary-checkout-program.ts";

process.exitCode = await exitCodeOf(main);
