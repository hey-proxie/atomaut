/**
 * library + rstest globalSetup: every test run has a `gh` SHIM first on `PATH`, on every host and in CI (HEY-178)
 *
 * no-token: gh -- the shim passes four local-only calls on with an empty GH_CONFIG_DIR and no token variable, and refuses the rest; nothing here reaches GitHub.
 *
 * THE GAP (HEY-111 / A11-587, atomaut#2311): a test that spawns `gh` without a stub of its own reaches the host's `gh`. HEY-133 made the agents host's wrapper refuse
 * a call that inherits the run's environment, but that holds only where the wrapper is the `gh` on `PATH`. On a plain CLI, and in CI, an unstubbed call goes to the
 * real `gh`, authenticated when the environment carries a token. Nothing recorded what the suite asks of it, and nothing failed the next test that writes through it.
 *
 * WHAT THE SHIM DOES:
 *   - it RECORDS every call in the run's ledger: the verdict, a tab, the calling process's `TMPDIR` (`private-temporary.ts` names it after the test file), a tab, the arguments;
 *   - it PASSES `--version`, `version`, `help` and `extension list` to the next `gh` on `PATH`, with `GH_CONFIG_DIR` naming an empty directory of the run's: none of the four
 *     reaches the network or a repository, and passing them keeps what CI's `gh` answers them today;
 *   - it REFUSES everything else, with exit 1 and one line on stderr. No real `gh` starts. It does not fake a success: a refused call sends the code under test down its own
 *     failure path, as `offline-fetch.ts` does for `fetch`.
 *
 * THE RUN'S ENVIRONMENT also loses the four token variables, so a call that reaches a `gh` past the shim by an absolute path is not authenticated. `GH_CONFIG_DIR` stays unset
 * in the run's environment (HEY-133's wrapper refusal depends on its absence); only the shim sets it, for the calls it passes on.
 *
 * A TEST'S OWN STUB STILL WINS: it prepends its directory to the `PATH` it inherited, so its `gh` is found before the shim.
 *
 * THE TEARDOWN PRINTS THE MEASUREMENT (one line per test file that called `gh`) and never fails the run on it: a test that needs a real `gh` fails because its call is refused.
 *
 * `test-run-gh-setup.ts` IS THE OTHER ENTRY, for the workers and for `node --test`. NOTHING HERE MAY IMPORT `project-config.ts` OR WHAT REACHES IT (as `test-host.ts`).
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { RUN_ROOT_ENV } from "./private-temporary.ts";
import { GH_GUARD_DIR_PREFIX, TEST_GH_GUARD_ENV } from "./test-run-markers.ts";
import type { FileCalls, LaidGuard, LayFiles, RemoveGuard, Teardown } from "./test-run-gh.types.ts";
export { TEST_GH_GUARD_ENV } from "./test-run-markers.ts";
/** The variables `gh` takes a credential from. The run carries none of them. */
export const GH_CREDENTIAL_ENV = ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"] as const;

const SHIM_NAME = "gh";
const LEDGER_NAME = "ledger";
const EMPTY_CONFIG_NAME = "config";
const PASSED = "passed";
const REFUSED = "refused";
const MAX_SHAPES_SHOWN = 4;

/**
 * The shim: POSIX `sh`. It finds its own directory from `$0` (the path `PATH` led to), so nothing of the run's environment reaches it but `PATH` and `TMPDIR`. The calls it
 * passes on are `--version` and `version` alone, `help` with anything, and `extension list`.
 */
const SHIM_SOURCE = `#!/bin/sh
guard=\${0%/*}
local_call=
args=$(printf '%s' "$*" | tr '\\n\\t' '  ')
case "$1" in
  --version | version) [ $# -eq 1 ] && local_call=1 ;;
  help) local_call=1 ;;
  extension) [ "$2" = list ] && local_call=1 ;;
esac
if [ -z "$local_call" ]; then
  printf '${REFUSED}\\t%s\\t%s\\n' "$TMPDIR" "$args" >> "$guard/${LEDGER_NAME}"
  echo "gh: refused by the test run (HEY-178): $args. A test gives gh a stub of its own, first on PATH." >&2
  exit 1
fi
printf '${PASSED}\\t%s\\t%s\\n' "$TMPDIR" "$args" >> "$guard/${LEDGER_NAME}"
next=
IFS=:
for dir in $PATH; do
  [ "$dir" = "$guard" ] && continue
  if [ -x "$dir/gh" ] && [ ! -d "$dir/gh" ]; then next="$dir/gh"; break; fi
done
unset IFS
if [ -z "$next" ]; then echo "gh: no gh after the test run's shim on PATH" >&2; exit 127; fi
GH_CONFIG_DIR="$guard/${EMPTY_CONFIG_NAME}" exec "$next" "$@"
`;

/** rstest's globalSetup entry: lay the guard in `process.env`, and return the teardown, which prints the summary and removes the guard. It never throws on what it counted. */
export default function setup(): Teardown {
  const guard = layRunGh(process.env);
  return () => {
    for (const line of summaryOf(guard.directory, process.env)) console.log(line);
    guard.remove();
  };
}

/**
 * The preload for a worker or for `node --import`: when `environment` already has a run's guard, only drop the tokens. Otherwise lay one, and print its summary to stderr and
 * remove it when the process exits.
 */
export function preloadRunGh(environment: NodeJS.ProcessEnv = process.env): void {
  dropTokens(environment);
  if (hasRunGh(environment)) return;
  const guard = layRunGh(environment);
  process.once("exit", () => {
    for (const line of summaryOf(guard.directory, environment)) console.error(line);
    guard.remove();
  });
}

/** Take the variables `gh` reads a credential from out of `environment`. */
export function dropTokens(environment: NodeJS.ProcessEnv): void {
  for (const name of GH_CREDENTIAL_ENV) Reflect.deleteProperty(environment, name);
}

/** Whether `environment` already has the guard of a run: the directory `TEST_GH_GUARD_ENV` names holds the shim, and is the first entry of `PATH`. */
export function hasRunGh(environment: NodeJS.ProcessEnv): boolean {
  const directory = environment[TEST_GH_GUARD_ENV];
  return Boolean(directory) && pathEntries(environment)[0] === directory && existsSync(join(directory ?? "", SHIM_NAME));
}

/**
 * Lay the guard in a new temporary directory: write the shim, make the ledger and the empty config directory, put the directory first on `environment.PATH`, name it in
 * `environment[TEST_GH_GUARD_ENV]`, and take the token variables out of `environment`.
 */
export function layRunGh(environment: NodeJS.ProcessEnv): LaidGuard {
  const directory = mkdtempSync(join(tmpdir(), GH_GUARD_DIR_PREFIX));
  const remove = () => rmSync(directory, { recursive: true, force: true });
  removingOnThrow(remove, () => writeGuardFiles(directory));
  Object.assign(environment, { PATH: [directory, ...pathEntries(environment)].join(delimiter), [TEST_GH_GUARD_ENV]: directory });
  dropTokens(environment);
  return { directory, remove };
}

/** Do `lay`, and call `remove` when it throws. */
function removingOnThrow(remove: RemoveGuard, lay: LayFiles): void {
  try {
    lay();
  } catch (error) {
    remove();
    throw error;
  }
}

/** Write the shim, the empty ledger and the empty config directory into `directory`. */
function writeGuardFiles(directory: string): void {
  mkdirSync(join(directory, EMPTY_CONFIG_NAME));
  writeFileSync(join(directory, LEDGER_NAME), "");
  writeFileSync(join(directory, SHIM_NAME), SHIM_SOURCE);
  chmodSync(join(directory, SHIM_NAME), 0o755);
}

/** The directories the `PATH` of `environment` names, in order. */
function pathEntries(environment: NodeJS.ProcessEnv): string[] {
  return (environment.PATH ?? "").split(delimiter).filter(Boolean);
}

/** The summary lines of the guard in `directory`, from its ledger as it is now. `environment` names the run's private temporary root, which turns a `TMPDIR` into a test file's path. */
export function summaryOf(directory: string, environment: NodeJS.ProcessEnv): string[] {
  const ledger = join(directory, LEDGER_NAME);
  return summaryLines(readLedger(existsSync(ledger) ? readFileSync(ledger, "utf8") : "", environment[RUN_ROOT_ENV]));
}

/** The summary lines for `calls`: a heading, then one line per test file that called `gh`. Nothing when none did. */
export function summaryLines(calls: readonly FileCalls[]): string[] {
  if (calls.length === 0) return [];
  const refused = calls.reduce((sum, file) => sum + file.refused, 0);
  const passed = calls.reduce((sum, file) => sum + file.passed, 0);
  return [`test run gh guard (HEY-178): ${calls.length} test files called gh: ${refused} calls refused, ${passed} passed to the next gh`, ...calls.map(summaryLine)];
}

/** One test file's summary line: `calls`' `file` path, its `refused` and `passed` counts, and the first of its call `shapes`. */
function summaryLine({ file, refused, passed, shapes }: FileCalls): string {
  const more = shapes.length > MAX_SHAPES_SHOWN ? `; +${shapes.length - MAX_SHAPES_SHOWN} more` : "";
  return `  ${file}: refused ${refused}, passed ${passed} (${shapes.slice(0, MAX_SHAPES_SHOWN).join("; ")}${more})`;
}

/**
 * Group the ledger's lines (`text`) by calling `TMPDIR`, sorted by test file. `runRoot` is the run's private temporary root: a `TMPDIR` inside it is named by its directory
 * name there, which is the test file's path (`private-temporary.ts`, `fileDirectoryName`). A call from a `TMPDIR` outside it is named by that `TMPDIR`.
 */
export function readLedger(text: string, runRoot?: string): FileCalls[] {
  const byFile = new Map<string, FileCalls>();
  const lines = text.split("\n").filter(Boolean);
  for (const line of lines) tally(byFile, line, runRoot);
  return byFile.values().toArray().toSorted((first, second) => first.file.localeCompare(second.file));
}

/** Add the ledger `line` to its test file's entry in `byFile`; `runRoot` is the run's private temporary root. */
function tally(byFile: Map<string, FileCalls>, line: string, runRoot: string | undefined): void {
  const [verdict, temporary = "", commandArguments = ""] = line.split("\t", 3);
  const file = fileNamed(temporary, runRoot);
  const calls = byFile.get(file) ?? { file, refused: 0, passed: 0, shapes: [] };
  byFile.set(file, calls);
  if (verdict === REFUSED) calls.refused += 1;
  else calls.passed += 1;
  const shape = shapeOf(commandArguments);
  if (!calls.shapes.includes(shape)) calls.shapes.push(shape);
}

/** The test file a call's `temporary`, its `TMPDIR`, stands for, written as its path again; `runRoot` is the run's private temporary root. */
function fileNamed(temporary: string, runRoot: string | undefined): string {
  if (!temporary) return "(no TMPDIR)";
  const inside = runRoot ? relative(runRoot, temporary) : "";
  if (!inside || inside.startsWith("..") || inside.includes("/")) return temporary;
  return inside.replaceAll("@-", "/").replaceAll("@@", "@");
}

/** The shape of a call's `commandArguments`: `api` for any API call, otherwise the first two words, which is the subcommand and what the measurement is about. */
function shapeOf(commandArguments: string): string {
  const words = commandArguments.split(" ").filter(Boolean);
  return words[0] === "api" ? "api" : words.slice(0, 2).join(" ") || "(no arguments)";
}
