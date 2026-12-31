#!/usr/bin/env node
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { main } from "../../specs/acceptance-commands.ts";

process.exit(await exitCodeOf(main));
