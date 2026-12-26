#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: plugin -- list, install, enable, disable, uninstall and configure the atomaut plugins of this machine (A11-158)
import { homedir } from "node:os";
import { liveSwitchListener } from "../../install/listener-switch.ts";
import { hostFilePath, readOrNull } from "../../install/paths.ts";
import { runPlugin } from "../../plugins/cli.ts";
import { defaultCatalog } from "../../plugins/registry.ts";

const hostPath = hostFilePath(process.env, homedir(), readOrNull);
process.exitCode = await runPlugin(process.argv.slice(2), { hostPath, catalog: defaultCatalog(), log: (line) => console.log(line), error: (line) => console.error(line), switchListener: liveSwitchListener(process.platform, homedir()) });
