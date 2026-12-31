#!/usr/bin/env node
import { main } from "../../ci/workflow-run-liveness.ts";
import { exitCodeOf } from "../../lib/processes/command-end.ts";

process.exit(await exitCodeOf(main));
