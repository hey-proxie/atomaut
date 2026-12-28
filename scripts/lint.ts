import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { eslintEntryOf, isEntryScript, LINT_TARGETS, runKeyedEslint } from "./lint-cache.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

if (isEntryScript(import.meta.url)) {
  process.exit(runKeyedEslint({ root, eslintEntry: eslintEntryOf(root), targets: LINT_TARGETS, extraArgs: process.argv.slice(2) }).status);
}
