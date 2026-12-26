#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: start, stop and status -- run an atomaut service (`herdr`, `instance`, `ui`, `terminal` or `auto-update`) as a launchd user agent on macOS or a systemd user unit on Linux
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { runCommand } from "../shell-command/command-exit.ts";
import { defaultServiceDependencies, main } from "../service.ts";

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  const argv = process.argv.slice(2);
  await runCommand(argv.join(" "), () => main(argv, defaultServiceDependencies()));
}
