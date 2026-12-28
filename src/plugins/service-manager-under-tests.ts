// @ts-check
/**
 * A TEST CHANGES NO REAL SERVICE (HEY-373). On 2026-12-24 a test run on a Mac replaced the user's own `launchctl` listener job with one from its temporary home: the manager's domain belongs to the
 * user, so a temporary `HOME` protects nothing. In a test run, a `launchctl` or `systemctl` call is refused unless it reaches a stand-in, names only units the test listed as its own, or reads and names no shipped
 * unit. `sudo` is looked through.
 */
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { basename, delimiter, join, relative, sep } from "node:path";

import { privateBase, RUN_ROOT_ENV, testFileOf } from "../test-host/private-temporary.ts";
import { GH_GUARD_DIR_PREFIX, TEST_GH_GUARD_ENV } from "../test-host/test-run-markers.ts";
import { accountMemoryBase } from "../ticket-mode/memory-folder/place.ts";
import type { Call, SudoCommand } from "./service-manager-under-tests.types.ts";
import type { Environment, ExemptCall } from "./service-manager-under-tests.types.ts";
import type { Grammar } from "./service-manager-under-tests.types.ts";

/** The variable a test sets to the prefixes, comma-separated, of the units and labels it makes itself. An entry without `test` in it is ignored, so no shipped name can be opened. */
export const SERVICE_UNITS_ENV = "ATOMAUT_TEST_SERVICE_UNITS";

/** What the names of the units and labels this tool ships, or ever shipped, begin with. */
const SHIPPED_PREFIXES = ["atomaut-", "agent-org-", "io.github.atomaut.", "io.github.agent-org.", "monitoring-"];


const GRAMMARS: Readonly<Record<string, Grammar>> = {
  launchctl: { reads: new Set(["print", "print-disabled", "list", "blame", "managername", "manageruid", "getenv"]), valued: new Set(), unitOf: launchdUnit },
  systemctl: {
    reads: new Set(["show", "show-environment", "list-units", "list-unit-files", "list-timers", "list-jobs", "list-dependencies", "is-active", "is-enabled", "is-failed", "status", "cat"]),
    valued: new Set(["-p", "--property", "-t", "--type", "--state", "-n", "--lines", "-o", "--output", "-H", "--host", "-M", "--machine", "-s", "--signal"]),
    unitOf: systemdUnit,
  },
};

/** The unit a `launchctl` argument, `word`, names: a `gui/<uid>/<label>` target names its label and `gui/<uid>` alone names none; a plist is named after its label. */
function launchdUnit(word: string): string | null {
  const parts = word.split("/");
  if (["gui", "user"].includes(parts[0])) return parts.length > 2 ? parts.at(-1) ?? null : null;
  if (parts[0] === "system") return parts.length > 1 ? parts.at(-1) ?? null : null;
  return basename(word, ".plist");
}

/** The unit a `systemctl` argument, `word`, names: itself, but for the `name=value` assignments of `set-property`. */
function systemdUnit(word: string): string | null {
  return word.includes("=") ? null : word;
}


/**
 * For a caller that throws on a failed call: throws the refusal of {@link refuseServiceManager} before anything is started.
 * @param file the program to run
 * @param commandArguments its arguments
 * @param environment the environment it would run in
 */
export function assertServiceManagerAllowed(file: string, commandArguments: readonly string[], environment: Environment = process.env): void {
  const refused = refuseServiceManager(file, commandArguments, environment);
  if (refused !== null) throw new Error(refused);
}

/**
 * Why `file` with `commandArguments` must not run in an environment of `environment`, or null when it may.
 * @param file the program to run, `sudo` included
 * @param commandArguments its arguments
 * @param environment the environment it would run in
 */
export function refuseServiceManager(file: string, commandArguments: readonly string[], environment: Environment): string | null {
  const sudo = basename(file) === "sudo" ? behindSudo(commandArguments) : null;
  const program = sudo?.program ?? file;
  const grammar = GRAMMARS[basename(program)];
  if (grammar === undefined || !isTestRun(environment) || isExempt({ file, program, commandArguments, sudo, grammar, environment })) return null;
  return `refused: ${testNamed(environment)} may not run \`${[file, ...commandArguments].join(" ")}\`: a test changes no real service (HEY-373). Give it a stand-in, or set ${SERVICE_UNITS_ENV} to the prefix of units of the test's own.`;
}

/**
 * The manager a `sudo` with `commandArguments` runs, and that manager's arguments. It is the first argument that is one, whatever flags come before: no list of which `sudo` flags take a value can then be wrong.
 */
function behindSudo(commandArguments: readonly string[]): SudoCommand {
  const at = commandArguments.findIndex((word) => GRAMMARS[basename(word)] !== undefined);
  return at === -1 ? { program: "", rest: [] } : { program: commandArguments[at], rest: commandArguments.slice(at + 1) };
}

/** Whether `environment` is a test run's. The run root is rstest's, the guard's variable is `node --test`'s with the preload, and the guard's directory on `PATH` is what a child given only `PATH` and `HOME` keeps. */
function isTestRun(environment: Environment): boolean {
  const runRoot = environment[RUN_ROOT_ENV];
  const guard = environment[TEST_GH_GUARD_ENV];
  return Boolean(runRoot || guard) || pathEntries(environment).some((directory) => basename(directory).startsWith(GH_GUARD_DIR_PREFIX));
}

/**
 * Whether a stand-in answers the call, or the call is one of the test's own units, so the guard lets it run.
 * @param call the call the guard is asked about
 */
function isExempt(call: ExemptCall): boolean {
  return isStandIn(spawnedFor(call.file, call.program), call.environment) || isAllowed(callOf(call.sudo?.rest ?? call.commandArguments, call.grammar), call.grammar.reads, ownPrefixes(call.environment));
}

/** The directories the `PATH` of `environment` names. */
function pathEntries(environment: Environment): string[] {
  return (environment.PATH ?? "").split(delimiter).filter(Boolean);
}

/**
 * Which program decides whether a call of `program`, started as `file`, reaches a stand-in. A real `sudo` looks a bare name up on its own path, so a stand-in on the test's `PATH` covers nothing behind it,
 * and it is `file`, the `sudo`, that has to be one.
 */
function spawnedFor(file: string, program: string): string {
  return program.includes("/") ? program : file;
}

/** Whether the program `file`, as the `PATH` of `environment` finds it, is a test's own: its real path is inside the run root, the temporary directory or where the runs' roots are made. */
function isStandIn(file: string, environment: Environment): boolean {
  const found = file.includes("/") ? file : pathEntries(environment).map((directory) => join(directory, file)).find(isExecutableFile);
  const real = found === undefined ? null : realPathOf(found);
  if (real === null) return false;
  return temporaryRoots(environment).some((root) => root !== sep && real.startsWith(root + sep));
}

/** The real paths a test of `environment` writes its stand-ins under. The account's home, not `HOME`, holds the runs' roots, or its memory base where the suite runs from memory (HEY-487): a child is often given a temporary `HOME` and no `TMPDIR`. */
function temporaryRoots(environment: Environment): string[] {
  const roots = [environment[RUN_ROOT_ENV], environment.TMPDIR, tmpdir(), privateBase(environment, userInfo().homedir), accountMemoryBase()];
  return roots.map((root) => (root ? realPathOf(root) : null)).filter((root) => root !== null);
}

function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function realPathOf(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}


/** The verb of `commandArguments` and the units they name: a `valued` flag takes the argument after it, and `unitOf` reads the unit an argument names. */
function callOf(commandArguments: readonly string[], { valued, unitOf }: Grammar): Call {
  const [verb = "", ...words] = plainWords(commandArguments, valued);
  return { verb, units: words.map(unitOf).filter((unit): unit is string => unit !== null) };
}

/** The words of `commandArguments` that are not flags, nor the value of one of the `valued` flags. */
function plainWords(commandArguments: readonly string[], valued: ReadonlySet<string>): string[] {
  return commandArguments.filter((word, at) => !word.startsWith("-") && !valued.has(commandArguments[at - 1] ?? ""));
}

/** The prefixes `environment` names as the test's own units. */
function ownPrefixes(environment: Environment): string[] {
  return (environment[SERVICE_UNITS_ENV] ?? "").split(",").map((entry) => entry.trim()).filter((entry) => /test/i.test(entry));
}

/**
 * Whether a test may make this call: a change names units, all of them the test's own, and a read names no shipped unit that is not.
 * @param call the call's verb and units
 * @param call.verb what the manager is asked to do
 * @param call.units the units the call names
 * @param reads the manager's verbs that change nothing
 * @param own the prefixes of the test's own units
 */
function isAllowed({ verb, units }: Call, reads: ReadonlySet<string>, own: readonly string[]): boolean {
  const isOwn = (unit: string) => own.some((prefix) => unit.startsWith(prefix));
  if (!reads.has(verb)) return units.length > 0 && units.every(isOwn);
  return units.every((unit) => isOwn(unit) || !isShipped(unit) || isListingOfOwn(unit, own));
}

/** Whether `unit` is named as one this tool ships. */
function isShipped(unit: string): boolean {
  return SHIPPED_PREFIXES.some((prefix) => unit.startsWith(prefix));
}

/**
 * Whether `unit` is a pattern, such as `x-ticket-*.service`, that lists the test's own units: what stands before its `*` begins one of `own`, and says more than a shipped prefix, which would list
 * every shipped unit too. `atomaut process` finds a ticket's processes with such a pattern.
 */
function isListingOfOwn(unit: string, own: readonly string[]): boolean {
  const [stem = "", ...rest] = unit.split("*");
  return rest.length > 0 && own.some((prefix) => prefix.startsWith(stem)) && SHIPPED_PREFIXES.every((prefix) => !prefix.startsWith(stem));
}

/** The test file whose private `TMPDIR` `environment` has, or "a test" when it names none. */
function testNamed(environment: Environment): string {
  const runRoot = environment[RUN_ROOT_ENV];
  const [directory = ""] = runRoot && environment.TMPDIR ? relative(runRoot, environment.TMPDIR).split(sep) : [];
  return directory === "" || directory === ".." ? "a test" : testFileOf(directory);
}
