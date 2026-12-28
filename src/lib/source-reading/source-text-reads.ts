/**
 * A MODULE'S SOURCE AS ONE TEXT, FOR THE TESTS THAT PIN IT.
 *
 * A module that a split moves into a directory of its own (`src/row-claim.ts` and `src/row-claim/`) keeps its text here: the module file followed by every
 * non-test file under its directory, sorted so the order is the same on every machine and every run. A pin on the module is then a pin on the
 * module's set of files, as `work-gate-source.ts` does for the gate, and a declaration, a slice or an occurrence count is found wherever it now lives.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { compareCodeUnits } from "../code-unit-order.ts";

/** `src/`, found from this file (`src/lib/`), so a test reads the checkout it runs in. */
const SRC = fileURLToPath(new URL("../..", import.meta.url));

/**
 * `src/<file>` (`file` is relative to `src/`, such as `row-claim.ts`), then `src/<stem>-program.ts` when `file` is a command that only starts it, then each
 * non-test file under `src/<stem>/`, joined with a newline. A module that is only its folder has no file of its own. `sourceDirectory` is for a
 * test that builds a fixture tree; every caller of the real checkout passes nothing.
 */
export function moduleSource(file: string, sourceDirectory: string = SRC): string {
  const stemDirectory = join(sourceDirectory, file.replace(/\.ts$/, ""));
  const moved = folderFiles(stemDirectory);
  const program = `${stemDirectory}-program.ts`;
  const started = existsSync(program) ? [readFileSync(program, "utf8")] : [];
  const own = moved.length > 0 && !existsSync(join(sourceDirectory, file)) ? [] : [readFileSync(join(sourceDirectory, file), "utf8")];
  return [...own, ...started, ...moved.map((entry) => readFileSync(join(stemDirectory, entry), "utf8"))].join("\n");
}

/** The non-test files under the module folder `directory`, in one order on every machine; none when the module has no folder. */
function folderFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .map((entry) => entry.replaceAll("\\", "/"))
    .filter((entry) => entry.endsWith(".ts") && !entry.endsWith(".test.ts"))
    .toSorted(compareCodeUnits);
}
