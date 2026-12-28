/**
 * The host project's rules files are not listed here, since a second list would drift from the project's own.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";

/** The host project's rules directory. atomaut carries no `.claude/rules/` of its own, so the tests that tie a mechanism to a rule read the rules the project agent-org serves. */
export const RULES_DIR = join(HOME_CHECKOUT, ".claude/rules");

/**
 * Every `.md` under the host project's rules directory, sorted so the text is the same on every machine. A check asks whether a rule says a thing, so a fact moved between files does not break it. It throws on an empty or absent directory, since an empty text would fail every match for the wrong reason.
 * @param directory the rules directory to read, `RULES_DIR` by default
 */
export function readLoadedRules(directory: string = RULES_DIR): string {
  const files = readdirSync(directory).filter((name) => name.endsWith(".md")).toSorted(compareCodeUnits);
  if (files.length === 0) throw new Error(`no rules files under ${directory}: an absent rule set is not an empty one`);
  return files.map((name) => readFileSync(join(directory, name), "utf8")).join("\n");
}
