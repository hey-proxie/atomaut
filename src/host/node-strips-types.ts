import { execFileSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, join } from "node:path";

/**
 * The two readings of `process.features.typescript` under which a `.ts` file runs: `strip` (Node 22.18+, 24) and `transform` (`--experimental-transform-types`).
 * Checkout-run code is `.ts` that `node <file>.ts` runs, which holds only on a Node that strips types, and a distro's Node may be built without the stripper and print `false`.
 * The property is a string, never `true`, so "not false" is not the test.
 */
export const STRIPPING_READINGS = Object.freeze(["strip", "transform"]);

/** Who asked for a binary, as the reading names it when that binary is the bad one. */
export const SESSION_PATH_CALLER = "a session's PATH";

const READ_TIMEOUT_MS = 10_000;
const LIST_TIMEOUT_MS = 30_000;
const NODE_NAME = "node";
const HOME_SPECIFIER = "%h";

export type NodeBinary = { binary: string, callers: string[] };
/** `feature` is what the binary printed; `unreadable` is why it printed nothing (never both). */
export type NodeStripReading = NodeBinary & ({ feature: string, unreadable?: undefined } | { feature?: undefined, unreadable: string });
/** `unlisted` is why the rendered units could not be listed, so the PATH `node` is all that was asked: a clear then is not "every node strips". */
export type NodeStripFact = { readings: NodeStripReading[], unlisted?: string };
export type Unit = { name: string, text: string };

const executable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * The first word of a command with systemd's `%h` specifier expanded, which is the only one a unit's `node` path is written with.
 * @param command the `Exec*` command a unit runs
 * @param home the directory `%h` stands for
 */
const programOf = (command: string, home: string): string => (command.split(/\s+/)[0] ?? "").replace(HOME_SPECIFIER, home);

/**
 * Every `Exec*=` command a unit runs, with systemd's own prefixes stripped (`-` ignore failure, `@` argv[0] override, `+`/`!` privilege). `host-units.ts`'s `execCommands` says the same; it is
 * not imported because the gate reaches this file and must not reach `host-units.ts` (`git log --all` would tax every test that imports the gate with `History: full`, #2174).
 * @param unitText the text of one rendered unit file
 */
const execCommandsOf = (unitText: string): string[] =>
  [...unitText.matchAll(/^Exec[A-Za-z]*=(.*)$/gm)].map((m) => m[1].trim().replace(/^[-@+!:]+/, "").trim()).filter((command) => command !== "");

/** `host-units/shipped-unit-texts-and-declarations.ts` beside this file: RESOLVED, never imported (see `execCommandsOf`). */
const HOST_UNITS_URL = new URL("../host-units/shipped-unit-texts-and-declarations.ts", import.meta.url).href;

/** The child's whole job (the module comes by environment: `changed-files.ts` reads `process.argv[1]` as a path): print the rendered units as JSON. A unit that will not render is left out (`host:check` names that defect, not this read). */
const LIST_UNITS_SCRIPT = `
const { shippedUnits, shippedUnitText } = await import(process.env.HOST_UNITS_MODULE);
const units = shippedUnits().flatMap((name) => {
  try { const text = shippedUnitText(name); return text === null ? [] : [{ name, text }]; } catch { return []; }
});
process.stdout.write(JSON.stringify(units));`;

/**
 * THE READ, ONCE PER RUN: what `process.features.typescript` prints for the PATH `node` and for every `node` a rendered unit names. `units` and `run` are the seams a test fills with a stand-in
 * `node`; the defaults are the host's. NEVER THROWS. Units that cannot be listed are said in `unlisted`, and the PATH `node` is still asked.
 * The binaries the host runs are asked, not CI's Node: a CI step would prove `actions/setup-node`'s upstream Node and pass on the day the host's was wrong.
 * A binary that cannot be run is a finding too, since absence is not a pass.
 * @param options the seams a test fills, all optional
 * @param options.units the rendered units, in place of listing them
 * @param options.run the way a binary is asked, the host's `printFeature` by default
 * @param options.env the environment the PATH is read from
 * @param options.home the directory `%h` stands for
 */
export function readNodeStrips({ units: given, run, env, home }: { units?: Unit[]; run?: (binary: string) => string; env?: NodeJS.ProcessEnv; home?: string } = {}): NodeStripFact {
  const { units, unlisted } = given === undefined ? unitsOrWhy() : { units: given, unlisted: undefined };
  const pathNode = nodeOnPath({ env });
  const missing: NodeStripReading[] = pathNode === null ? [{ binary: NODE_NAME, callers: [SESSION_PATH_CALLER], unreadable: "no executable `node` on PATH" }] : [];
  const readings = [...missing, ...binariesToAsk({ pathNode, units, home }).map((entry) => askBinary(entry, run))];
  return unlisted === undefined ? { readings } : { readings, unlisted };
}

/** The units, or why they could not be listed (a project that declares no `units` block, a host file that will not load). */
function unitsOrWhy(): { units: Unit[], unlisted?: undefined } | { units: Unit[], unlisted: string } {
  try {
    return { units: renderedUnits() };
  } catch (error) {
    return { units: [], unlisted: error instanceof Error ? error.message.split("\n")[0] : String(error) };
  }
}

/** The rendered units of the tool and the project, as they would be installed, listed in a CHILD (the fence above). THROWS when the units cannot be listed at all. */
export function renderedUnits(): Unit[] {
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", LIST_UNITS_SCRIPT],
    { encoding: "utf8", timeout: LIST_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOST_UNITS_MODULE: HOST_UNITS_URL } });
  return JSON.parse(out) as Unit[];
}

/**
 * Asks one binary. NEVER THROWS: a binary that is missing, not executable, times out, exits non-zero or prints nothing is `unreadable` with the reason.
 * @param entry the binary and the units that name it
 * @param run how the binary is asked
 */
export function askBinary(entry: NodeBinary, run: (binary: string) => string = printFeature): NodeStripReading {
  try {
    const feature = run(entry.binary).trim();
    return feature === "" ? { ...entry, unreadable: "it printed nothing" } : { ...entry, feature };
  } catch (error) {
    return { ...entry, unreadable: error instanceof Error ? error.message.split("\n")[0] : String(error) };
  }
}

function printFeature(binary: string): string {
  return execFileSync(binary, ["-p", "process.features.typescript"], { encoding: "utf8", timeout: READ_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * Every distinct binary to ask, the PATH one first (when there is one: a PATH with no `node` is reported by `readNodeStrips`, never asked, because a bare `node` would be resolved by THIS process's PATH).
 * @param options the PATH's `node`, the units and the home directory
 * @param options.pathNode the `node` the PATH resolves, or null when there is none
 * @param options.units the rendered units
 * @param options.home the directory `%h` stands for
 */
export function binariesToAsk({ pathNode, units, home }: { pathNode: string | null, units: Unit[], home?: string }): NodeBinary[] {
  const merged = new Map<string, Set<string>>();
  const add = ({ binary, callers }: NodeBinary) => merged.set(binary, new Set([...(merged.get(binary) ?? []), ...callers]));
  if (pathNode !== null) add({ binary: pathNode, callers: [SESSION_PATH_CALLER] });
  unitNodeBinaries(units, home).forEach(add);
  return [...merged].map(([binary, names]) => ({ binary, callers: [...names].sort() }));
}

/**
 * The `node` binaries the units' `Exec*` lines name, each with the units that name it. Other programs (`bash`, `pnpm`) start the PATH `node` and are covered by it.
 * @param units the rendered units to read
 * @param home the directory `%h` stands for, the user's home by default
 */
export function unitNodeBinaries(units: Unit[], home: string = homedir()): NodeBinary[] {
  const callers = new Map<string, Set<string>>();
  for (const { name, text } of units) {
    execCommandsOf(text).forEach((command) => {
      const program = programOf(command, home);
      if (basename(program) === NODE_NAME) callers.set(program, (callers.get(program) ?? new Set()).add(name));
    });
  }
  return [...callers].map(([binary, names]) => ({ binary, callers: [...names].sort() }));
}

/**
 * The `node` that `PATH` resolves, or null: the first executable `node` on it, as the shell would find it.
 * @param options the environment and the executable test
 * @param options.env the environment whose PATH is searched
 * @param options.isExecutable whether a path can be run, the host's check by default
 */
export function nodeOnPath({ env = process.env, isExecutable = executable }: { env?: NodeJS.ProcessEnv; isExecutable?: (path: string) => boolean } = {}): string | null {
  const found = (env.PATH ?? "").split(delimiter).filter((dir) => dir !== "").map((dir) => join(dir, NODE_NAME)).find(isExecutable);
  return found ?? null;
}

/**
 * Whether a reading is one under which a `.ts` file runs. An unreadable binary is not.
 * @param reading the reading to judge
 */
export const canStrip = (reading: NodeStripReading): boolean => reading.feature !== undefined && STRIPPING_READINGS.includes(reading.feature);

/**
 * What a bad reading says in one clause: the binary, who runs it, and what it printed or why it printed nothing.
 * @param reading the reading that is bad
 */
export const describeBad = (reading: NodeStripReading): string =>
  `${reading.binary} (${reading.callers.join(", ")}) ${reading.unreadable === undefined ? `prints \`${reading.feature}\`` : `could not be run: ${reading.unreadable}`}`;
