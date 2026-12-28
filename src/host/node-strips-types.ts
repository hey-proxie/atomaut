import { homedir } from "node:os";
import { basename } from "node:path";

import type { NodeBinary, Unit } from "./node-strips-types.types.ts";

const NODE_NAME = "node";
const HOME_SPECIFIER = "%h";

/**
 * Orders two strings by code unit, the order the plain `sort()` gives them.
 * @param a the first string
 * @param b the second string
 */
const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

/**
 * The first word of a command with systemd's `%h` specifier expanded, which is the only one a unit's `node` path is written with.
 * @param command the `Exec*` command a unit runs
 * @param home the directory `%h` stands for
 */
const programOf = (command: string, home: string): string => (command.split(/\s+/, 1)[0] ?? "").replace(HOME_SPECIFIER, () => home);

/**
 * Every `Exec*=` command a unit runs, with systemd's own prefixes stripped (`-` ignore failure, `@` argv[0] override, `+`/`!` privilege). `host-units.ts`'s `execCommands` says the same; it is
 * not imported because the gate reaches this file and must not reach `host-units.ts` (`git log --all` would tax every test that imports the gate with `History: full`, #2174).
 * @param unitText the text of one rendered unit file
 */
const execCommandsOf = (unitText: string): string[] =>
  unitText.matchAll(/^Exec[A-Za-z]*=(.*)$/gm).map((m) => m[1].trim().replace(/^[-@+!:]+/, "").trim()).filter((command) => command !== "").toArray();

/**
 * The programs a unit's text runs that are `node`, with `%h` expanded to `home`.
 * @param text the unit's text
 * @param home the directory `%h` stands for
 */
const nodePathsOf = (text: string, home: string): string[] => execCommandsOf(text).map((command) => programOf(command, home)).filter((program) => basename(program) === NODE_NAME);

/**
 * The `node` binaries the units' `Exec*` lines name, each with the units that name it. Other programs (`bash`, `pnpm`) start the PATH `node` and are covered by it.
 * @param units the rendered units to read
 * @param home the directory `%h` stands for, the user's home by default
 */
export function unitNodeBinaries(units: Unit[], home: string = homedir()): NodeBinary[] {
  const callers = new Map<string, Set<string>>();
  for (const { name, text } of units) {
    for (const program of nodePathsOf(text, home)) callers.set(program, (callers.get(program) ?? new Set()).add(name));
  }
  return [...callers].map(([binary, names]) => ({ binary, callers: [...names].toSorted(compareCodeUnits) }));
}
