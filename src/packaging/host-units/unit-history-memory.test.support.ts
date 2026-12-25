/**
 * Test support: the git reads of `orphan-origin-git.ts`, answered from a history held as plain data. `orphaned-unit-retirements.e2e.test.ts` runs one list of
 * cases against this and git.
 */
import { basename } from "node:path";

/** The units some commit on `HEAD` deleted, and the commit that added each unit on any ref (a ref other than `HEAD`, which is every entry here). */
export type UnitHistory = { deleted?: readonly string[]; added?: Readonly<Record<string, string>> };

/**
 * The stand-in over `history`, a whole (not shallow) one. An addition is seen only when every ref is asked, as for a unit on an unmerged branch.
 * @param history what the commits did
 */
export function memoryUnitHistory(history: UnitHistory): (args: string[]) => string {
  const { deleted = [], added = {} } = history;
  return (args) => {
    if (args[0] === "rev-parse") return "false\n";
    const unit = basename(args[args.length - 1]!);
    if (args.includes("--diff-filter=D")) return deleted.includes(unit) ? `${"d".repeat(40)}\n` : "";
    if (args.includes("--diff-filter=A") && args.includes("--all")) return added[unit] === undefined ? "" : `${added[unit]}\n`;
    if (args.includes("--diff-filter=A")) return "";
    throw new Error(`the stand-in history does not answer ${args.join(" ")}`);
  };
}
