// @ts-check
/**
 * A TEST CHANGES NO REAL SERVICE (HEY-373). On 2026-12-24 a test run on a Mac replaced the user's own `launchctl` listener job with one from its temporary home: the manager's domain belongs to the
 * user, so a temporary `HOME` protects nothing. In a test run, a `launchctl` or `systemctl` call is refused unless it reaches a stand-in, names only units the test listed as its own, or reads and names no shipped
 * unit. `sudo` is looked through.
 */
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { basename, delimiter, join, relative, sep } from "node:path";
import { privateBase, RUN_ROOT_ENV, testFileOf } from "../test-host/private-tmp.ts";
import { GH_GUARD_DIR_PREFIX, TEST_GH_GUARD_ENV } from "../test-host/test-run-markers.ts";

/** The variable a test sets to the prefixes, comma-separated, of the units and labels it makes itself. An entry without `test` in it is ignored, so no shipped name can be opened. */
export const SERVICE_UNITS_ENV = "ATOMAUT_TEST_SERVICE_UNITS";

/** What the names of the units and labels this tool ships, or ever shipped, begin with. */
const SHIPPED_PREFIXES = ["atomaut-", "agent-org-", "io.github.atomaut.", "io.github.agent-org.", "monitoring-"];

/** How one manager's arguments are read: its verbs that change nothing, its flags whose value is the next argument, and the unit a plain argument names, or null for none. */
type Grammar = Readonly<{ reads: ReadonlySet<string>; valued: ReadonlySet<string>; unitOf: (word: string) => string | null }>;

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
  if (["gui", "user"].includes(parts[0])) return parts.length > 2 ? parts[parts.length - 1] : null;
  if (parts[0] === "system") return parts.length > 1 ? parts[parts.length - 1] : null;
  return basename(word, ".plist");
}

/** The unit a `systemctl` argument, `word`, names: itself, but for the `name=value` assignments of `set-property`. */
function systemdUnit(word: string): string | null {
  return word.includes("=") ? null : word;
}

type Env = Readonly<Record<string, string | undefined>>;

/**
 * For a caller that throws on a failed call: throws the refusal of {@link refuseServiceManager} before anything is started.
 * @param file the program to run
 * @param args its arguments
 * @param env the environment it would run in
 */
export function assertServiceManagerAllowed(file: string, args: readonly string[], env: Env = process.env): void {
  const refused = refuseServiceManager(file, args, env);
  if (refused !== null) throw new Error(refused);
}

/**
 * Why `file` with `args` must not run in an environment of `env`, or null when it may.
 * @param file the program to run, `sudo` included
 * @param args its arguments
 * @param env the environment it would run in
 */
export function refuseServiceManager(file: string, args: readonly string[], env: Env): string | null {
  const sudo = basename(file) === "sudo" ? behindSudo(args) : null;
  const program = sudo?.program ?? file;
  const grammar = GRAMMARS[basename(program)];
  if (grammar === undefined || !isTestRun(env)) return null;
  if (isStandIn(spawnedFor(file, program), env) || isAllowed(callOf(sudo?.rest ?? args, grammar), grammar.reads, ownPrefixes(env))) return null;
  return `refused: ${testNamed(env)} may not run \`${[file, ...args].join(" ")}\`: a test changes no real service (HEY-373). Give it a stand-in, or set ${SERVICE_UNITS_ENV} to the prefix of units of the test's own.`;
}

/**
 * The manager a `sudo` with `args` runs, and that manager's arguments. It is the first argument that is one, whatever flags come before: no list of which `sudo` flags take a value can then be wrong.
 */
function behindSudo(args: readonly string[]): { program: string; rest: string[] } {
  const at = args.findIndex((word) => GRAMMARS[basename(word)] !== undefined);
  return at === -1 ? { program: "", rest: [] } : { program: args[at], rest: args.slice(at + 1) };
}

/** Whether `env` is a test run's. The run root is rstest's, the guard's variable is `node --test`'s with the preload, and the guard's directory on `PATH` is what a child given only `PATH` and `HOME` keeps. */
function isTestRun(env: Env): boolean {
  return Boolean(env[RUN_ROOT_ENV] || env[TEST_GH_GUARD_ENV]) || pathEntries(env).some((dir) => basename(dir).startsWith(GH_GUARD_DIR_PREFIX));
}

/** The directories the `PATH` of `env` names. */
function pathEntries(env: Env): string[] {
  return (env.PATH ?? "").split(delimiter).filter(Boolean);
}

/**
 * Which program decides whether a call of `program`, started as `file`, reaches a stand-in. A real `sudo` looks a bare name up on its own path, so a stand-in on the test's `PATH` covers nothing behind it,
 * and it is `file`, the `sudo`, that has to be one.
 */
function spawnedFor(file: string, program: string): string {
  return program.includes("/") ? program : file;
}

/** Whether the program `file`, as the `PATH` of `env` finds it, is a test's own: its real path is inside the run root, the temporary directory or where the runs' roots are made. */
function isStandIn(file: string, env: Env): boolean {
  const found = file.includes("/") ? file : pathEntries(env).map((dir) => join(dir, file)).find(isExecutableFile);
  const real = found === undefined ? null : realPathOf(found);
  if (real === null) return false;
  return temporaryRoots(env).some((root) => root !== sep && real.startsWith(root + sep));
}

/** The real paths a test of `env` writes its stand-ins under. The account's home, not `HOME`, holds the runs' roots: a child is often given a temporary `HOME` and no `TMPDIR`. */
function temporaryRoots(env: Env): string[] {
  const roots = [env[RUN_ROOT_ENV], env.TMPDIR, tmpdir(), privateBase(env, userInfo().homedir)];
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

type Call = Readonly<{ verb: string; units: string[] }>;

/** The verb of `args` and the units they name: a `valued` flag takes the argument after it, and `unitOf` reads the unit an argument names. */
function callOf(args: readonly string[], { valued, unitOf }: Grammar): Call {
  const [verb = "", ...words] = plainWords(args, valued);
  return { verb, units: words.map(unitOf).filter((unit): unit is string => unit !== null) };
}

/** The words of `args` that are not flags, nor the value of one of the `valued` flags. */
function plainWords(args: readonly string[], valued: ReadonlySet<string>): string[] {
  return args.filter((word, at) => !word.startsWith("-") && !valued.has(args[at - 1] ?? ""));
}

/** The prefixes `env` names as the test's own units. */
function ownPrefixes(env: Env): string[] {
  return (env[SERVICE_UNITS_ENV] ?? "").split(",").map((entry) => entry.trim()).filter((entry) => /test/i.test(entry));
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
  return rest.length > 0 && own.some((prefix) => prefix.startsWith(stem)) && !SHIPPED_PREFIXES.some((prefix) => prefix.startsWith(stem));
}

/** The test file whose private `TMPDIR` `env` has, or "a test" when it names none. */
function testNamed(env: Env): string {
  const runRoot = env[RUN_ROOT_ENV];
  const [dir = ""] = runRoot && env.TMPDIR ? relative(runRoot, env.TMPDIR).split(sep) : [];
  return dir === "" || dir === ".." ? "a test" : testFileOf(dir);
}
