/**
 * The command table (`src/commands.ts`) read as text: the check of a change and the choice of end-to-end tests judge a tree they do not load.
 * @module
 */
import { posix } from "node:path";

import type { SourceText } from "./index.types.ts";

const COMMAND_TABLE = "src/commands.ts";
const COMMAND = /"([\w:.-]+)":\s*\{\s*program:\s*"([\w./-]+\.ts)"/g;

/**
 * The module each command of the table among `sources` runs, by command name; a bundled plugin's program is not among them. Empty when `sources` has no table.
 * @param sources the files of the tree
 */
export function commandModules(sources: readonly SourceText[]): Map<string, string> {
  const table = sources.find((source) => source.path === COMMAND_TABLE)?.text ?? "";
  return new Map(table.matchAll(COMMAND).map(([, name, module]) => [name, posix.join(posix.dirname(COMMAND_TABLE), module)]));
}
