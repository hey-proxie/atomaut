#!/usr/bin/env node
// @ts-check
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { defaultServiceDependencies } from "../service.ts";
import { runCommand } from "../shell-command/command-exit.ts";
import { main } from "./service-command.ts";

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  const argv = process.argv.slice(2);
  await runCommand(argv.join(" "), () => main(argv, defaultServiceDependencies()));
}
