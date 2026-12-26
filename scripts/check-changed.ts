#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: `npm run check:changed` -- one check of the change a worker is making: lint on the changed files, typecheck of the whole program, and the tests that cover it (A11-307)
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { entry } from "./check-changed-program.ts";

const checkout = join(dirname(fileURLToPath(import.meta.url)), "..");
process.exit(await entry(process.argv.slice(2), checkout));
