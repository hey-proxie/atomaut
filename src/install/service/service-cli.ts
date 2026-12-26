#!/usr/bin/env node
// @ts-check
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { runCommand } from "../shell-command/command-exit.ts";
import { defaultServiceDependencies, main } from "../service.ts";

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  const argv = process.argv.slice(2);
  await runCommand(argv.join(" "), () => main(argv, defaultServiceDependencies()));
}
