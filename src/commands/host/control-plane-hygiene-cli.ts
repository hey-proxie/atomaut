#!/usr/bin/env node
// @ts-check
import { main } from "../../host/control-plane-hygiene.ts";
import { exitCodeOf } from "../../lib/processes/command-end.ts";

process.exit(await exitCodeOf(main));
