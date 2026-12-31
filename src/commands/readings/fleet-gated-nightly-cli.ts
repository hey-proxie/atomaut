#!/usr/bin/env node
// @ts-check
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { main } from "../../readings/fleet-gated-nightly.ts";

process.exit(await exitCodeOf(main));
