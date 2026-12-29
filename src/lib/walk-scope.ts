/**
 * COPIED FROM `packages/guards/src/walk-scope.ts` at 42cfb887d (#2623, child 5 of #69; ADR 0040, decision 4): the tool's own copy, and the ONE copy the tool keeps (a11ign/agent-org#522).
 * The product keeps its original and the two can drift, with no cross-repository pin: `agent-org-outward-edges.test.ts` compares them.
 * CHANGED FROM THE ORIGINAL, 461 NAMED LINES:
 * - its dynamic import of ci-changed, which was `../../../scripts/ci-changed.ts` and is now `@hey-proxie/toolchain/lib/ci-changed`, the tool's declared dependency
 * - its REPO_ROOT computation, now the project's checkout (`HOME_CHECKOUT`, refused by name when blank: a ticket-only host has no project tree, HEY-149) and not a count of directories up from `src` (#3074)
 * - the original's JSDoc type annotations (`@param`, `@returns`, `@type`, `@typedef`), which this copy writes as TypeScript syntax or drops (the `js-to-ts` sweep, agent-org#431), the renamed locals (A11-528) and the bodies moved into functions of their own (A11-524). The count is the reader's own, 461 lines of the original with no counterpart here, and a ceiling.
 * - the git command line's reading (`GIT_OPTION_WITH_VALUE` to `gitInvocation`), moved into `src/lib/walk-scope/git-command-line.ts`, and the observer's allowlists and the refusal's wording (`WHOLE_REPOSITORY` to `remedyFor`), moved into `src/lib/walk-scope/allowlists-and-refusal.ts`
 * - its comments, which this repository's lint wants in blocks on declarations
 * ==== end of copy header ====
 */
/** IMPORT THIS FIRST in a declaring guard. ES module bodies evaluate in import order, so a read made by a module imported above this one happens before the observer is installed and is not seen. `declared-walk-scope.test.ts` pins the ordering. */
import type * as childProcessModule from "node:child_process";
import type * as fsModule from "node:fs";
import { createRequire, type Module, syncBuiltinESMExports } from "node:module";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type nodeTestModule from "node:test";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import type * as workerThreadsModule from "node:worker_threads";

import { inScope, parseWalkScope } from "@hey-proxie/toolchain/lib/walk-scope-declaration";

import { HOME_CHECKOUT } from "../project/project-config.ts";
import { compareCodeUnits } from "./code-unit-order.ts";
import { projectRootOrRefuse } from "./state-files/settings-root.ts";
import type { AnswerRecorder, CallRecorder, CommandOptions, CwdOption, EnvironmentOption, GitRunParts, ModuleParent, Observation, ObservationHandlers, ObservedFunction, SpawnOptions, ThrowReport, TrackedWork, WalkScopeState } from "./walk-scope.types.ts";
import { DECLARER_BUILTINS, isUnboundedRead, namedSample, remedyFor, WHOLE_REPOSITORY } from "./walk-scope/allowlists-and-refusal.ts";
import { isFileUrl, isFunction, optionsOf } from "./walk-scope/call-arguments.ts";
import { gitInvocation, gitPathspecs } from "./walk-scope/git-command-line.ts";

export { DECLARER_BUILTINS, ESM_UNSYNCED, NOT_WRAPPED, WHOLE_REPOSITORY } from "./walk-scope/allowlists-and-refusal.ts";
export { inScope, parseWalkScope } from "@hey-proxie/toolchain/lib/walk-scope-declaration";

const require = createRequire(import.meta.url);
/** Loaded through `require`, so each is the object whose functions the observer replaces, not an ES module's frozen view of it. */
const fs: typeof fsModule = require("node:fs");
const childProcess: typeof childProcessModule = require("node:child_process");
const workerThreads: typeof workerThreadsModule = require("node:worker_threads");
const nodeTest: typeof nodeTestModule = require("node:test");
const moduleApi: typeof Module = require("node:module");

/** The project's checkout, which every declared scope is relative to: the toolchain's copy would fix it at its own install directory, which is not the project once installed. A count of directories up from `src/lib` reaches the home directory in this repository, and comparisons are against real paths, since on macOS `/tmp` is a link to `/private/tmp`. */
export const REPO_ROOT = fs.realpathSync.native(projectRootOrRefuse(HOME_CHECKOUT, "walk-scope's REPO_ROOT (the project tree a declared scope is relative to)"));

/** Registered, so a wrapper installed by one copy of this module is recognised by the other. Each wrapper holds the observer's state under it. */
const OBSERVED = Symbol.for("agent-org.walk-scope: this function records before it calls through");

/** The state of the observer that is installed in this process, read from a wrapper it put in place, or undefined when none is. */
const installedState: WalkScopeState | undefined = Reflect.get(workerThreads.Worker, OBSERVED);

/** One observer per process, not per copy of this module: under rstest a test file and its imports are bundled into two instances, and only the copy preloaded before the bundle installs before a test binds a built-in. So the second copy takes the state of the first, with its unwrapped `fs` functions, whose lookups would otherwise be recorded as the guard's reads. */
const STATE: WalkScopeState = installedState ?? {
  observedReads: new Set(),
  originals: { realpath: fs.realpathSync.native, exists: fs.existsSync, stat: fs.statSync, readFile: fs.readFileSync },
};

const unbounded = (how: string) => `${WHOLE_REPOSITORY} -- ${how}`;

/** Captured before install() wraps them, so the observer's own lookups are never counted as the guard's reads; a second copy takes the first copy's. */
const realpathOriginal = STATE.originals.realpath;
const existsOriginal = STATE.originals.exists;
const statOriginal = STATE.originals.stat;
const readFileOriginal = STATE.originals.readFile;

const isInside = (path: string, directory: string) => {
  const relativePath = relative(directory, path);
  return relativePath === "" || (relativePath !== ".." && !relativePath.startsWith("../") && !isAbsolute(relativePath));
};

/**
 * This checkout's git directories: `.git`, or in a worktree (where `.git` is a file naming its gitdir) that directory and the common one behind it, and only `.git` when the tree was exported without one. A worktree's index lives outside the worktree, so a check of "inside REPO_ROOT" alone would call a read of it a read of somewhere else.
 * @param root the checkout whose git directories are wanted
 */
function gitDirectoriesOf(root: string) {
  const dotGit = join(root, ".git");
  if (!existsOriginal(dotGit)) return [dotGit];
  const pointer = statOriginal(dotGit).isDirectory() ? null
    : /^gitdir:\s*(.+)$/m.exec(readFileOriginal(dotGit, "utf8"))?.[1]?.trim();
  const gitDirectory = pointer ? resolve(root, pointer) : dotGit;
  const commonFile = join(gitDirectory, "commondir");
  const common = existsOriginal(commonFile) ? resolve(gitDirectory, readFileOriginal(commonFile, "utf8").trim()) : gitDirectory;
  return [...new Set([dotGit, gitDirectory, common].map(realOf))];
}

/**
 * The real path of `absolute`, through its longest prefix that exists -- a file not yet created still has one.
 * @param absolute the path to resolve
 */
function realOf(absolute: string) {
  const rest = [];
  let head = absolute;
  for (; !existsOriginal(head); head = dirname(head)) {
    if (dirname(head) === head) return absolute;
    rest.push(basename(head));
  }
  return join(realpathOriginal(head), ...rest.toReversed());
}
const GIT_DIRECTORIES = gitDirectoriesOf(REPO_ROOT);

const baseOf = (cwd: unknown): string => resolve(process.cwd(),
  cwd instanceof URL ? fileURLToPath(cwd) : (typeof cwd === "string" ? cwd : "."));

const GLOB_SYNTAX = /[*?[\]{}()!]/;

const POPULATION_FREE_GIT = new Set(["rev-parse", "config", "var", "version", "check-ref-format"]);

/**
 * A command line only a shell can read: `git ls-files | wc -l` is two processes, and which paths the second touches is not in the string.
 */
const SHELL_SYNTAX = /[|&;<>()$`\\"'*?[\]{}~!#\n]/;

/** Is `function_` one of this module's wrappers? The exhaustiveness test asks this of every function it finds. */
export function isObserved(function_: unknown) {
  return typeof function_ === "function" && Object.hasOwn(function_, OBSERVED);
}

/** Each takes the path it reads first; `cp` walks its source, so it lists. */
const LISTS = ["readdir", "opendir", "cp"];
const READS = ["readFile", "stat", "lstat", "access", "open", "realpath", "readlink", "exists", "statfs",
  "copyFile", "rename", "link", "watch"];

const whole = (how: string) => () => { STATE.observedReads.add(unbounded(how)); };

/** Every route to the tree is recorded here or listed in `NOT_WRAPPED` with why it cannot read unseen, and `declared-walk-scope.test.ts` fails on any route that is neither. What this cannot see, such as a computed `import()`, a `ChildProcess` built by hand or a builtin outside `DECLARER_BUILTINS`, is refused in a declaring guard's own first-party import closure, which trusts third-party code not to do these. Named ESM imports are a snapshot of a builtin's exports, so `syncBuiltinESMExports` re-points them at the wrappers. */
function install() {
  for (const [owner, name, record, after] of [...fsObservations(), ...beyondFsObservations()]) {
    const original: unknown = Reflect.get(owner, name);
    if (isFunction(original)) Object.assign(owner, { [name]: observedVersionOf(original, record, after) });
  }
  observeWorkers();
  syncBuiltinESMExports();
}

/** Replaces `Worker` with one that records, as it starts, that a worker thread's reads are not visible here. */
function observeWorkers() {
  const { Worker } = workerThreads;
  workerThreads.Worker = class ObservedWorker extends Worker {
    constructor(...arguments_: ConstructorParameters<typeof Worker>) {
      STATE.observedReads.add(unbounded("a worker thread, whose reads are not visible here"));
      super(...arguments_);
    }
  };
  Object.defineProperty(workerThreads.Worker, OBSERVED, { value: STATE });
}

/** What a call of each `fs` function reads: a read, a listing, or a glob. */
const fsRecorders: ObservationHandlers = {
  read: ([target]: unknown[]) => recordRead(target),
  list: ([target]: unknown[]) => recordListing(target),
  glob: ([pattern, options]: unknown[]) => recordGlob(pattern, optionsOf(options)),
};

/** The `fs` functions to observe, each with what a call of it reads. */
function* fsObservations(): Generator<Observation> {
  for (const owner of [fs, fs.promises]) yield* ownerObservations(owner, fsRecorders);
  for (const name of ["createReadStream", "openAsBlob", "watchFile"]) yield [fs, name, fsRecorders.read];
  yield* childProcessObservations();
}

/** The `child_process` functions to observe, each with what a call of it reads. */
function* childProcessObservations(): Generator<Observation> {
  for (const name of ["execFileSync", "spawnSync", "execFile", "spawn", "fork"]) {
    yield [childProcess, name, ([file, ...rest]) => (recordSpawn(name === "fork" ? process.execPath : file, rest))];
  }
  for (const name of ["exec", "execSync"]) {
    yield [childProcess, name, ([command, options]) => recordCommandLine(command, optionsOf(options))];
  }
}

function* ownerObservations(owner: Observation[0], { read, list, glob }: ObservationHandlers): Generator<Observation> {
  for (const name of LISTS) { yield [owner, name, list]; yield [owner, `${name}Sync`, list]; }
  for (const name of READS) { yield [owner, name, read]; yield [owner, `${name}Sync`, read]; }
  yield [owner, "glob", glob];
  yield [owner, "globSync", glob];
}

/**
 * A wrapper of `original` that records before it calls through -- or, given `after`, once it has returned or thrown, for the calls whose answer is what was read (`_resolveFilename`, `findPackageJSON`). Own properties are carried across: `realpathSync.native` is called directly, and `exists` keeps a `util.promisify.custom`.
 * @param original the function the wrapper calls through
 * @param record what to record of each call, before it is made
 * @param after receives the call's answer once it has returned or thrown: undefined when the call threw
 */
function observedVersionOf(original: ObservedFunction, record: CallRecorder, after?: AnswerRecorder): ObservedFunction {
  const observed = observingWrapper(original, record, after);
  carryOwnProperties(observed, original);
  Object.defineProperty(observed, OBSERVED, { value: STATE });
  return observed;
}

function observingWrapper(original: ObservedFunction, record: CallRecorder, after?: AnswerRecorder) {
    return function observed(this: unknown, ...arguments_: unknown[]) {
    record(arguments_);
    if (!after) return original.apply(this, arguments_);
    const result = applyReportingThrow(original, this, { args: arguments_, after });
    after(arguments_, result);
    return result;
  };
}

const CARRIED_OVER_SKIPPED = new Set<PropertyKey>(["length", "name", "prototype"]);

function carryOwnProperties(observed: ObservedFunction, original: ObservedFunction) {
  for (const key of Reflect.ownKeys(original)) {
    if (CARRIED_OVER_SKIPPED.has(key)) continue;
    Object.defineProperty(observed, key, (Object.getOwnPropertyDescriptor(original, key) as PropertyDescriptor));
  }
}

/**
 * Calls `original`, and when it throws, reports that to `after` before the error is rethrown: a throw is recorded, never swallowed.
 * @param original the function the wrapper calls through
 * @param bound the `this` it is called with
 * @param call the call's arguments, and the callback that receives its answer
 * @param call.args the arguments of the call
 * @param call.after receives an undefined answer when the call threw
 */
function applyReportingThrow(original: ObservedFunction, bound: unknown, { args, after }: ThrowReport): unknown {
  try {
    return original.apply(bound, args);
  } catch (error) {
    after(args, undefined);
    throw error;
  }
}

/**
 * The allowlisted builtins' surface beyond `fs` and `child_process`: each call that starts something the observer cannot see, or reads a path through an internal binding. `process.loadEnvFile`, `dlopen` and `findPackageJSON` read through internal bindings, so they are wrapped as reads; `process.binding`, `execve`, loader hooks and builtins outside `DECLARER_BUILTINS` are the whole repository.
 */
function* beyondFsObservations(): Generator<Observation> {
  yield [nodeTest, "run", whole("node:test's run(), whose child processes are started by Node's internal spawn")];
  yield [process, "loadEnvFile", ([path = ".env"]) => recordRead(path)];
  yield [process, "dlopen", ([, filename]) => recordRead(filename)];
  yield [process, "execve", whole("process.execve, which replaces this process")];
  for (const name of ["binding", "_linkedBinding"]) yield [process, name, whole(`process.${name}, Node's raw internals`)];
  yield [process, "getBuiltinModule", recordBuiltinRequest];
  yield [moduleApi, "_resolveFilename", () => {}, recordResolution];
  yield [moduleApi, "findPackageJSON", () => {}, (_arguments, found) => recordPackageLookup(found)];
  for (const name of ["register", "registerHooks"]) yield [moduleApi, name, whole(`module.${name}, a loader hook`)];
}

/**
 * A path the process opened, statted, copied or tested. The root itself is no population.
 * @param target the path, URL or descriptor the call was given
 * @param base the directory a relative path resolves from
 */
function recordRead(target: unknown, base = process.cwd()) {
  const path = repositoryPath(target, base);
  if (path) STATE.observedReads.add(path);
}

/**
 * A read's repo-relative path ("" is the root), a whole-repository marker, or null when it is no read of the tree at all. Third-party `node_modules` is no population: `pnpm-lock.yaml` decides it, and a change to that is a broad diff that runs every guard before any narrowing (`declared-walk-scope.test.ts` pins this). A workspace link is not excluded, since `realOf` has already turned `node_modules/@a11ign/judge` into `packages/judge`.
 * Under `runs/`, which is gitignored, nothing is a changed file, so counting it would make a verdict depend on whether a machine has a corpus.
 * @param target the path, URL or descriptor the call was given
 * @param base the directory a relative path resolves from
 */
function repositoryPath(target: unknown, base: string) {
  let absolute = absoluteOf(target, base);
  if (absolute === null) return null;
  if (!isInside(absolute, REPO_ROOT) || absolute.split(sep).includes("node_modules")) absolute = realOf(absolute);
  if (GIT_DIRECTORIES.some((directory) => isInside(absolute, directory))) return unbounded("read inside the git directory");
  if (!isInside(absolute, REPO_ROOT)) return null;
  const relativePath = relative(REPO_ROOT, absolute);
  if (relativePath === "runs" || relativePath.startsWith(`runs${sep}`) || relativePath.split(sep).includes("node_modules")) return null;
  return relativePath;
}

/**
 * A `node:` specifier names a builtin, never a file: resolved against the working directory, a stack frame's `node:internal/...` name landed inside the repository under `rstest --coverage`. It is checked before `fileURLToPath`, which throws on a `node:` URL, and a file descriptor is null since its open was already recorded.
 * @param target the path, URL or descriptor a call was given
 * @param base the directory a relative path resolves from
 * @returns an absolute path, or null for a descriptor
 */
function absoluteOf(target: unknown, base: string): string | null {
  let path = target;
  const nodeSpecifier = (typeof path === "string" && path.startsWith("node:")) || (path instanceof URL && path.protocol === "node:");
  if (nodeSpecifier) return null;
  if (isFileUrl(path)) path = fileURLToPath(path);
  if (typeof path !== "string" && !Buffer.isBuffer(path)) return null;
  return resolve(base, String(path));
}

function recordBuiltinRequest([id]: unknown[]) {
  const name = String(id).replace(/^node:/, "");
  if (!Object.hasOwn(DECLARER_BUILTINS, name)) STATE.observedReads.add(unbounded(`getBuiltinModule("${name}"), not allowlisted`));
}

/**
 * Where `findPackageJSON` walked: from its start up to the manifest it found -- all of that directory.
 * @param found what `findPackageJSON` returned: a manifest's path, or nothing when it found none
 */
function recordPackageLookup(found: unknown) {
  if (typeof found === "string") recordRead(dirname(found));
  else STATE.observedReads.add(unbounded("findPackageJSON found no manifest, having walked to the root"));
}

/**
 * What a CommonJS `require`/`require.resolve` resolved to -- or, for a relative request that failed, where it looked.
 * @param pair the module request as it was written, and the module that made it
 * @param pair.0 the module request as it was written
 * @param pair.1 the module that made the request
 * @param resolved the path it resolved to, or undefined when it failed
 */
function recordResolution([request, parent]: unknown[], resolved: unknown) {
  if (typeof resolved === "string" && isAbsolute(resolved)) { recordRead(resolved); return; }
  const from = (parent as ModuleParent | undefined)?.filename;
  if (resolved === undefined && /^\.{0,2}\//.test(String(request))) {
    recordRead(String(request), typeof from === "string" ? dirname(from) : process.cwd());
  }
}

function recordCommandLine(command: unknown, options: CommandOptions | undefined) {
  const line = String(command).trim();
  if (/^git\s/.test(line) && !SHELL_SYNTAX.test(line)) recordGit(line.split(/\s+/).slice(1), options);
  else STATE.observedReads.add(unbounded(`a shell ran \`${line.slice(0, 60)}\``));
}

/**
 * Run from somewhere else, such as a fixture repository in a temp directory, git reads nothing here unless something points it back.
 * @param arguments_ the git command line's words, after `git`
 * @param options the spawn or exec options, which may name the working directory and environment
 */
function recordGit(arguments_: unknown[], options: CommandOptions | undefined) {
  const git = gitInvocation(arguments_.map(String), baseOf(options?.cwd));
  if (repositoryPath(git.where, git.where) === null) {
    if (pointedBackHere(git, options)) STATE.observedReads.add(unbounded(`git ${git.subcommand}, pointed back at this checkout`));
    return;
  }
  if (git.subcommand === undefined || POPULATION_FREE_GIT.has(git.subcommand)) return;
  const pathspecs = gitPathspecs(git.subcommand, git.rest);
  if (pathspecs === null) { STATE.observedReads.add(unbounded(`git ${git.subcommand}`)); return; }
  if (pathspecs.length === 0) recordListing(".", git.where);
  for (const spec of pathspecs) recordGlob(spec, { cwd: git.where });
}

/**
 * A directory the process LISTED. Listing the root is walking the whole repository.
 * @param target the directory the call was given
 * @param base the directory a relative path resolves from
 */
function recordListing(target: unknown, base = process.cwd()) {
  const path = repositoryPath(target, base);
  if (path !== null) STATE.observedReads.add(path === "" ? unbounded("listed the repository root") : path);
}

/**
 * A glob lists from its static prefix: `packages/{a,b}/src/**` walks `packages`.
 * @param pattern the glob, or a list of them
 * @param options the glob's options, whose `cwd` it resolves from
 */
function recordGlob(pattern: unknown, options: CwdOption | undefined) {
  for (const each of [pattern].flat()) recordListing(staticPrefixOf(String(each)), baseOf(options?.cwd));
}

function staticPrefixOf(pattern: string): string {
  const segments = pattern.split("/");
  const firstGlob = segments.findIndex((segment) => GLOB_SYNTAX.test(segment));
  return firstGlob === -1 ? pattern : segments.slice(0, firstGlob).join("/");
}

/**
 * A git run from OUTSIDE this checkout that is pointed back at it anyway: by `--git-dir` or `--work-tree`, by a `GIT_*` variable in the environment it runs with (git exports `GIT_DIR` into every hook), or by an operand, as a clone source is.
 * @param invocation the git run: where it runs, its redirects and its arguments
 * @param invocation.where the directory it runs from
 * @param invocation.redirects the values of `--git-dir` and `--work-tree`
 * @param invocation.rest its arguments after `git`'s own options
 * @param options the spawn or exec options, whose environment may hold `GIT_*` variables
 */
function pointedBackHere({ where, redirects, rest }: GitRunParts, options: EnvironmentOption | undefined) {
  const environment = ((options?.env ?? process.env) as Record<string, unknown>);
  const fromEnvironment = Object.entries(environment)
    .filter(([key, value]) => key.startsWith("GIT_") && typeof value === "string")
    .flatMap(([, value]) => String(value).split(delimiter));
  const operands = rest.filter((argument) => !argument.startsWith("-"));
  return [...redirects, ...fromEnvironment, ...operands].some((value) => pointsHere(value, where));
}

/**
 * Does `value`, read as a path from `where`, name this checkout or its git directories?
 * @param value the path, or a `file:` URL, as git was given it
 * @param where the directory it is read from
 */
function pointsHere(value: string, where: string) {
  if (value === "") return false;
  const path = /^file:\/\//.test(value) && URL.canParse(value) ? fileURLToPath(value) : value;
  const absolute = realOf(resolve(where, path));
  return isInside(absolute, REPO_ROOT) || GIT_DIRECTORIES.some((directory) => isInside(absolute, directory));
}

/**
 * Any other child process is the whole repository, since what it reads is invisible here, and an unverifiable declaration is the one this check refuses.
 * @param file the program being spawned
 * @param rest the arguments after `file`, in whichever overload was used
 */
function recordSpawn(file: unknown, rest: unknown[]) {
  const arguments_ = Array.isArray(rest[0]) ? rest[0] : [];
  const options = (
    rest.find((r) => r !== null && typeof r === "object" && !Array.isArray(r)) as SpawnOptions | undefined);
  const name = basename(String(file));
  if (options?.shell) recordCommandLine([file, ...arguments_].join(" "), options);
  else if (basename(String(file)) === "git") recordGit(arguments_, options);
  else STATE.observedReads.add(unbounded(`a child process, \`${name}\`, whose reads are not visible here`));
}
if (installedState === undefined) install();

/**
 * The paths read while `run` runs, and only those -- how `declared-walk-scope.test.ts` proves each route is seen. Tested against `readsSoFar()` instead, a path something else had already read would pass vacuously.
 * @param run the work whose reads are collected
 */
export async function readsDuring(run: TrackedWork): Promise<string[]> {
  const outer = STATE.observedReads;
  STATE.observedReads = new Set();
  return collectThenRestore(run, outer);
}

async function collectThenRestore(run: TrackedWork, outer: typeof STATE.observedReads): Promise<string[]> {
  try {
    await run();
    return [...STATE.observedReads].toSorted(compareCodeUnits);
  } finally {
    for (const path of STATE.observedReads) outer.add(path);
    STATE.observedReads = outer;
  }
}

/**
 * Register the guard's own check: once every test in the file has run, anything it read outside its declared scope fails the file. The scope is parsed from the file's source, not passed in, so the check tests the literal the selector reads: two copies of one fact can differ. The parser lives in the toolchain so the selector can read declarations without installing this module.
 * Undeclared means unbounded: a guard that declares nothing is never narrowed, since a wrong narrowing would silently stop it running. The check registers through ESM `node:test`, not `require`, because under rstest a `require` of it is not redirected and its `after` never fires.
 * A read set is verified only on the runs where the guard runs, in the environment it ran in.
 * @param testUrl the declaring guard's `import.meta.url`
 */
export async function declareWalkScope(testUrl: string) {
  const testPath = fileURLToPath(testUrl);
  const scope = parseWalkScope(fs.readFileSync(testPath, "utf8"));
  if (scope === null) {
    throw new Error(`walk-scope: ${relative(REPO_ROOT, testPath)} calls declareWalkScope but declares no WALK_SCOPE`);
  }
  after(() => verifyDeclaredScope(testPath, scope));
}

/**
 * Checks the reads taken when the tests finished against the scope and the guard's own import closure. The snapshot comes first, before this check reads anything itself, since its own lookups would otherwise count as the guard's reads.
 * @param testPath the declaring guard's file, absolute
 * @param scope the repo-relative paths the declaration covers
 */
async function verifyDeclaredScope(testPath: string, scope: readonly string[]) {
  const reads = readsSoFar();
  const own = await importClosureOf(testPath);
  const outside = readsOutsideScope(reads, scope, own);
  if (outside.length > 0) {
    throw new Error(`${relative(REPO_ROOT, testPath)} declares WALK_SCOPE ${JSON.stringify(scope)} and read `
      + `${outside.length} path(s) outside it: ${namedSample(outside)}. ${remedyFor(outside)}`);
  }
}

/**
 * The repo-relative files of the guard's own import closure, with the runner's own paths. Its modules are imported dynamically, so the selector's module graph never loads ahead of the observer in a declarer's import order.
 * @param testPath the declaring guard's file, absolute
 */
async function importClosureOf(testPath: string) {
  const [{ sourceClosure, packageIndex }, { knownPackages }] = await Promise.all(
    [import("@hey-proxie/toolchain/lib/walk-scope-discovery"), import("@hey-proxie/toolchain/lib/ci-changed")]);
  const packages = packageIndex(REPO_ROOT, knownPackages(REPO_ROOT), { scope: "@atomaut", names: ["atomaut", "atomaut-ui"] });
  const own = new Set([...sourceClosure(testPath, REPO_ROOT, packages)]
    .map((absolute) => relative(REPO_ROOT, absolute)));
  for (const path of runnerOwnedPaths(testPath)) own.add(path);
  return own;
}

/**
 * Paths a TEST RUNNER reads on a test file's behalf, which are the runner's and not the guard's population.
 * rstest looks for `__snapshots__/<file>.snap` beside every test file it runs, so a declarer whose scope does not contain its own directory failed its check on that probe alone.
 * @param testPath absolute
 * @returns repo-relative
 */
export function runnerOwnedPaths(testPath: string): string[] {
  return [relative(REPO_ROOT, join(dirname(testPath), "__snapshots__", `${basename(testPath)}.snap`))];
}

/**
 * The reads a declaration does not cover: outside the scope and outside the guard's own import closure.
 * The closure is excluded because a change to it already selects the guard PRECISELY, whatever its scope -- reading its own imports is not a population, it is the guard's code.
 * @param reads repo-relative
 * @param scope repo-relative paths the declaration covers
 * @param ownFiles repo-relative paths in the guard's import closure
 */
export function readsOutsideScope(reads: readonly string[], scope: readonly string[], ownFiles: ReadonlySet<string>) {
  return reads.filter((path) => isUnboundedRead(path) || (!ownFiles.has(path) && !inScope(path, scope)));
}

/** Every repo-relative path read since this module was imported. */
export function readsSoFar() {
  return [...STATE.observedReads].toSorted(compareCodeUnits);
}
