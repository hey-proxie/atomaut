#!/usr/bin/env node
// @ts-check
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { main, print } from "../../ticket-mode/check-evidence/ui-served-command.ts";

refuseUnknownFlags(["--json"], { entry: import.meta.url, command: "atomaut ticket:ui-served" });
print(main(process.argv.slice(2)));
