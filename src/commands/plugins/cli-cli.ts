#!/usr/bin/env node
// @ts-check
import { homedir } from "node:os";

import { liveSwitchListener } from "../../install/listener/listener-switch.ts";
import { hostFilePath, readOrNull } from "../../install/paths.ts";
import { runPlugin } from "../../plugins/management/cli.ts";
import { defaultCatalog } from "../../plugins/registry.ts";

const hostPath = hostFilePath(process.env, homedir(), readOrNull);
process.exitCode = await runPlugin(process.argv.slice(2), { hostPath, catalog: defaultCatalog(), log: (line) => console.log(line), error: (line) => console.error(line), switchListener: liveSwitchListener(process.platform, homedir()) });
