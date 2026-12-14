/**
 * Where the program of an `agent-org <command>` is, for a module that SPAWNS one. A program another module starts is named by its command, as `bin.ts` runs it, and never by a relative
 * path literal: `check:changed` reads such a literal as an import edge (`scripts/rstest/import-graph.ts`), and two of them tied row mode to the ticket side in one import cycle (HEY-80).
 * It imports the command table and `node:` built-ins only.
 *
 * @module
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { COMMANDS } from "./commands.ts";

const SOURCE_ROOT = dirname(fileURLToPath(import.meta.url));
const PROGRAMS: Readonly<Record<string, string>> = COMMANDS;

/**
 * The absolute path of the program `agent-org <name>` runs. THROWS for a name the command table does not hold.
 *
 * @param name the command, as `commands.ts` lists it
 */
export function commandProgram(name: string): string {
  if (!Object.hasOwn(PROGRAMS, name)) throw new Error(`no agent-org command is named "${name}"`);
  return join(SOURCE_ROOT, PROGRAMS[name]);
}
