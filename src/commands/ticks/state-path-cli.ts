#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- `packaging/bin-commands.test.ts` reads this header only from a line comment
// command: state:path -- print where one state entry lives on this host, for a process outside atomaut that must not spell the directory
import { main } from "../../ticks/state-path-command.ts";

main(process.argv.slice(2));
