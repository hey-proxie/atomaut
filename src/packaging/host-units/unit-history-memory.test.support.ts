/**
 * Test support: the git reads of `orphan-origin-git.ts`, answered from a history held as plain data. `orphaned-unit-retirements.e2e.test.ts` runs one list of
 * cases against this and git.
 */
import { basename } from "node:path";

import { present } from "../../lib/present.ts";
import type { StandInGit, UnitHistory } from "./unit-history-memory.test.support.types.ts";

/**
 * The stand-in over `history`, a whole (not shallow) one. An addition is seen only when every ref is asked, as for a unit on an unmerged branch.
 * @param history what the commits did
 */
export function memoryUnitHistory(history: UnitHistory): StandInGit {
  const { deleted = [], added = {} } = history;
  return (commandArguments) => {
    if (commandArguments[0] === "rev-parse") return "false\n";
    const unit = basename(present(commandArguments.at(-1), "the last argument of the git command"));
    if (commandArguments.includes("--diff-filter=D")) return deleted.includes(unit) ? `${"d".repeat(40)}\n` : "";
    if (commandArguments.includes("--diff-filter=A") && commandArguments.includes("--all")) return added[unit] === undefined ? "" : `${added[unit]}\n`;
    if (commandArguments.includes("--diff-filter=A")) return "";
    throw new Error(`the stand-in history does not answer ${commandArguments.join(" ")}`);
  };
}
