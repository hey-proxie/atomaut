#!/usr/bin/env node
// @ts-check

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { exitCodeOf } from "../lib/processes/command-end.ts";
import { doctorCommand } from "./doctor/doctor-command.ts";

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  process.exitCode = await exitCodeOf(async () => {
    if (await doctorCommand(process.argv.slice(2)) === "now") process.exit(0);
  });
}
