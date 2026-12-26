#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: break-check -- small faults in the lines a branch changes, and the ones no test notices (HEY-439)
import { breakCheck } from "../break-check/command.ts";

const code = await breakCheck(process.argv.slice(2));
process.stdout.write("", () => process.exit(code));
