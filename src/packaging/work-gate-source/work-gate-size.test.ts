/**
 * (a11ign#5152) NO CAUSE MODULE IMPORTS ANOTHER.
 *
 * Each cause family lives in its own module under `src/work-gate/causes/`, so parallel rows do not collide on one file. A cause that reaches into a sibling is a
 * second file every fix to either must be ordered against, so shared code goes in a base module beside `causes/`.
 *
 * The rule is a function over text, paired with the fixtures that turn it red and the ones that do not, so a reader that matched nothing (a regex that missed
 * `export ... from`) fails here and not by passing on the real tree.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { blankComments } from "../../lib/blank-comments.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { CauseModuleImport, CauseModuleText } from "./work-gate-size.types.ts";

const SRC = fileURLToPath(new URL("../..", import.meta.url));
const CAUSES = join(SRC, "work-gate", "causes");

/** Fewer cause modules than this means the walk found a different directory, not that the split was undone (22 at the split). */
const FEWEST_CAUSE_MODULES = 10;

/**
 * One sentence per import of `cause` that lands in a sibling cause module; empty when it imports none. The result is a list of sentences.
 * @param cause the cause module being checked, its path and its text
 */
function causeCouplings(cause: CauseModuleText): string[] {
  const found: string[] = [];
  for (const spec of specifiersOf(cause.source)) found.push(...couplingOf({ file: cause.file, spec }));
  return found;
}

function couplingOf({ file, spec }: CauseModuleImport): string[] {
  if (!spec.startsWith(".")) return [];
  const target = resolve(dirname(file), spec);
  if (target !== file && target.startsWith(CAUSES + sep)) return [`${basename(file)} imports another cause module (${spec}): move the shared code to a base module beside causes/`];
  return [];
}

/** The module specifiers `source` imports or re-exports from, static or dynamic, with comments removed so a header that quotes an import does not enlist the file. */
function specifiersOf(source: string): string[] {
  const code = blankComments(source);
  return code.matchAll(/\b(?:from\s*|import\s*\(\s*|import\s+)["']([^"']+)["']/g).map((m) => m[1]!).toArray();
}

const basename = (file: string): string => file.slice(file.lastIndexOf(sep) + 1);

function causeModules(directory: string = CAUSES): string[] {
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((entry) => entry.endsWith(".ts") && !entry.endsWith(".test.ts"))
    .map((entry) => join(directory, entry))
    .toSorted(compareCodeUnits);
}

test("no cause module imports another cause module", () => {
  const modules = causeModules();
  assert.ok(modules.length >= FEWEST_CAUSE_MODULES, `POSITIVE CONTROL for the loop below: ${modules.length} cause modules found under ${relative(SRC, CAUSES)}, expected at least ${FEWEST_CAUSE_MODULES}`);
  const couplings = modules.flatMap((file) => causeCouplings({ file, source: readFileSync(file, "utf8") }));
  assert.deepEqual(couplings, []);
});

test("CONTROL (both directions): a sibling import and a re-export from a sibling are each named, and base-module, package and type-only-from-base imports are not", () => {
  const file = join(CAUSES, "pr-checks.ts");
  const coupled = (source: string) => causeCouplings({ file, source });
  assert.equal(coupled(`import { x } from "./rows-offer.ts";`).length, 1, "a sibling cause module");
  assert.equal(coupled(`export { y } from "./pr-reviews.ts";`).length, 1, "a re-export is an import");
  assert.equal(coupled(`import type { T } from "./rows-offer.ts";`).length, 1, "a type import couples the files as much as a value one");
  assert.equal(coupled(`const m = await import("./rows-offer.ts");`).length, 1, "a dynamic import");
  assert.deepEqual(coupled(`import { v } from "../reads.ts";\nimport { n } from "node:fs";\nimport { z } from "../../red-pr.ts";\nimport type { P } from "../pr-state.ts";`), [], "base modules, a package and a file outside the gate");
  assert.deepEqual(coupled(`// import { x } from "./rows-offer.ts";\n/* import { y } from "./pr-reviews.ts"; */\nexport const a = 1;`), [], "a comment that quotes an import");
  assert.deepEqual(coupled(`import { s } from "./pr-checks.ts";`), [], "a module is not coupled to itself");
});
