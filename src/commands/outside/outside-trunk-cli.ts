#!/usr/bin/env node
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { main } from "../../outside/outside-trunk.ts";

process.exit(await exitCodeOf(main));
