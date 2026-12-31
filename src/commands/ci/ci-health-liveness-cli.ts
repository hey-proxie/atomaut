#!/usr/bin/env node
// @ts-check
import { main } from "../../ci/ci-health-liveness.ts";
import { exitCodeOf } from "../../lib/processes/command-end.ts";

process.exit(await exitCodeOf(main));
