/**
 * Split out of `src/lib/walk-scope.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: BOUNDED_OPTIONS, DECLARER_BUILTINS, ESM_UNSYNCED, GIT_OPTION_WITH_VALUE, NOT_WRAPPED, SHELL_SYNTAX, STATE, WHOLE_REPOSITORY, absoluteOf, baseOf, boundsNothingAway, collectThenRestore, gitPathspecs, isFileUrl, isInside, isUnboundedRead, readsDuring, readsOutsideScope, readsSoFar, remedyFor, unbounded. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { fileURLToPath } from "node:url";
import { isAbsolute, relative, resolve } from "node:path";
import { inScope } from "@hey-proxie/toolchain/lib/walk-scope-declaration";

/** A read that cannot be bounded to a subtree -- a whole-repository walk. Never inside any declared scope. */
export const WHOLE_REPOSITORY = "(the whole repository)";

/**
 * ONE OBSERVER PER PROCESS, not per copy of this module (#1349). Under rstest a test file and its imports are
 * bundled, so the copy `--import` loads BEFORE the bundle and the copy inside the bundle are two instances. Only
 * the preloaded one installs before a test binds a built-in -- measured, a named `openSync`, `readdir`,
 * `spawnSync` or `fs/promises` `readFile` was unseen otherwise, while `readFileSync` was seen. So both copies
 * share this state, only the first installs, and the second reuses the first's UNWRAPPED `fs` functions: its
 * own lookups would otherwise be recorded as the guard's reads.
 */
export const STATE: { observedReads: Set<string>; installed: boolean; originals?: Record<string, any>; } = (globalThis as any)[Symbol.for("agent-org.walk-scope")] ??= {
  observedReads: new Set(), installed: false };

export const unbounded = (how: string) => `${WHOLE_REPOSITORY} -- ${how}`;

export const isInside = (path: string, dir: string) => {
  const rel = relative(dir, path);
  return rel === "" || (rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel));
};

export const baseOf = (cwd: unknown): string => resolve(process.cwd(),
  cwd instanceof URL ? fileURLToPath(cwd) : typeof cwd === "string" ? cwd : ".");

// `git`'s own options that take a value in the NEXT argument. Unskipped, `git -c core.quotepath=off ls-files
// scripts` reads its subcommand as `core.quotepath=off` -- unknown, so the whole repository. That fails closed,
// but it fails a declaration that was right; skipping the value is what lets the pathspec bound it.
export const GIT_OPTION_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);

// The options that change WHICH files `ls-files` or `grep` reads are the ones that take a pattern or a file
// (`-x`, `--exclude-from`, `--with-tree`, `-f`) or reach outside the path (`--exclude-standard` reads the root
// `.gitignore`, `--no-index` the filesystem). Rather than list those -- a list of the dangerous is the list
// that misses one -- this lists what is known to bound nothing away, and anything else is the whole repository.
const BOUNDED_OPTIONS = {
  "ls-files": {
    flags: new Set(["--cached", "--stage", "--full-name", "--deduplicate", "--error-unmatch", "--eol", "--debug",
      "--sparse", "--others", "--modified", "--deleted", "--unmerged", "--killed", "--directory",
      "--no-empty-directory", "--resolve-undo"]),
    short: "zcstvfomduk",
    inline: ["--format=", "--abbrev"],
    valued: new Set<string>(),
  },
  grep: {
    flags: new Set(["--cached", "--name-only", "--files-with-matches", "--files-without-match", "--count",
      "--ignore-case", "--word-regexp", "--invert-match", "--extended-regexp", "--fixed-strings", "--perl-regexp",
      "--basic-regexp", "--quiet", "--null", "--full-name", "--line-number", "--column", "--no-color", "--heading",
      "--break", "--only-matching", "--all-match", "--and", "--or", "--not", "--text"]),
    short: "lLnciwvEFPGqzhHIoa",
    inline: ["--max-count=", "--max-depth=", "--context=", "--after-context=", "--before-context=", "--threads="],
    // Their values are a pattern or a number, never a path.
    valued: new Set(["-e", "-m", "--max-count", "-A", "-B", "-C", "--after-context", "--before-context",
      "--context", "--max-depth", "--threads"]),
  },
};

// A command line only a shell can read: `git ls-files | wc -l` is two processes, and which paths the second
// touches is not in the string.
export const SHELL_SYNTAX = /[|&;<>()$`\\"'*?[\]{}~!#\n]/;

/**
 * Every function on `fs`, `fs.promises` and `child_process` that is NOT wrapped, and why it cannot read a
 * path the observer has not already seen. Keyed by name without `Sync`. `declared-walk-scope.test.ts` fails on
 * any function that is neither wrapped nor here -- which is what makes "every route" a claim a test checks.
 */
export const NOT_WRAPPED = Object.freeze({
  fs: Object.freeze({
    appendFile: "writes", writeFile: "writes", truncate: "writes", mkdir: "creates", unlink: "deletes",
    rm: "deletes", rmdir: "deletes", mkdtemp: "creates a new, empty directory",
    mkdtempDisposable: "creates a new, empty directory", symlink: "stores its target as a string, unread",
    chmod: "changes metadata", lchmod: "changes metadata", chown: "changes metadata", lchown: "changes metadata",
    utimes: "changes metadata", lutimes: "changes metadata",
    close: "a descriptor, whose `open` was recorded", read: "a descriptor, whose `open` was recorded",
    readv: "a descriptor, whose `open` was recorded", write: "a descriptor", writev: "a descriptor",
    fstat: "a descriptor, whose `open` was recorded", fsync: "a descriptor", fdatasync: "a descriptor",
    ftruncate: "a descriptor", fchmod: "a descriptor", fchown: "a descriptor", futimes: "a descriptor",
    unwatchFile: "stops a `watchFile` that was recorded", createWriteStream: "writes", WriteStream: "writes",
    FileWriteStream: "writes", Utf8Stream: "writes", Dir: "the handle `opendir` returns, which was recorded",
    Dirent: "an entry `readdir`/`opendir` returns", Stats: "a result, not a call",
    _toUnixTimestamp: "converts a time", ReadStream: "UNSEEN when constructed directly -- a subclass would "
      + "break `instanceof` for every stream `createReadStream` returns -- so refused in a declarer instead",
    FileReadStream: "the same class as `ReadStream`, under its other name",
  }),
  "child_process": Object.freeze({
    ChildProcess: "UNSEEN when constructed by hand and started with `.spawn()` -- refused in a declarer instead",
    _forkChild: "Node's own IPC setup inside a forked child; no guard calls it",
  }),
  test: Object.freeze({
    ...Object.fromEntries(["after", "afterEach", "before", "beforeEach", "describe", "it", "only",
      "skip", "suite", "test", "todo"].map((name) => [name, "registers a test or a hook; reads nothing"])),
    expectFailure: "registers a test that is expected to fail, as `skip` and `todo` register theirs; reads nothing",
    getTestContext: "returns the running test's context object (or undefined outside a test); reads nothing",
  }),
  module: Object.freeze({
    Module: "a module record; loading one resolves through `_resolveFilename` and reads through `fs`, both wrapped",
    SourceMap: "parses a source map it is handed", _debug: "a debug logger",
    _findPath: "Node's internal probe, called by the wrapped `_resolveFilename` -- refused in a declarer's own source",
    _initPaths: "reads `NODE_PATH` from the environment", _load: "resolves through `_resolveFilename`, which is wrapped",
    _nodeModulePaths: "computes a list of directories; reads nothing",
    _resolveLookupPaths: "computes a list of directories; reads nothing", _preloadModules: "startup only",
    runMain: "startup only", createRequire: "the `require` it returns resolves through `_resolveFilename`, which "
      + "is wrapped, and reads through the wrapped `fs`",
    enableCompileCache: "caches compiled code for modules already loaded -- no population",
    flushCompileCache: "caches compiled code for modules already loaded -- no population",
    getCompileCacheDir: "names a directory; reads nothing", findSourceMap: "an in-memory lookup",
    getSourceMapsSupport: "a setting", setSourceMapsSupport: "a setting", isBuiltin: "a name check",
    stripTypeScriptTypes: "transforms a string it is handed", syncBuiltinESMExports: "re-points bindings",
  }),
  process: Object.freeze({
    ...Object.fromEntries(["_debugEnd", "_debugProcess", "_fatalException", "_getActiveHandles",
      "_getActiveRequests", "_kill", "_rawDebug", "_startProfilerIdleNotifier", "_stopProfilerIdleNotifier",
      "_tickCallback", "abort", "assert", "availableMemory", "constrainedMemory", "cpuUsage", "cwd", "emitWarning",
      "exit", "getActiveResourcesInfo", "getegid", "geteuid", "getgid", "getgroups", "getuid",
      "hasUncaughtExceptionCaptureCallback", "hrtime", "initgroups", "kill", "memoryUsage", "nextTick",
      "openStdin", "reallyExit", "ref", "resourceUsage", "setSourceMapsEnabled",
      "setUncaughtExceptionCaptureCallback", "setegid", "seteuid", "setgid", "setgroups", "setuid",
      "threadCpuUsage", "umask", "unref", "uptime"].map((name) => [name, "takes no path"])),
    chdir: "moves where a RELATIVE path resolves from; every read is resolved against the cwd when it is made",
    emit: "an emitter's own `emit`, which a test runner installs on `process`; takes no path",
    // #1349: present only in a process FORKED with an IPC channel -- rstest's `forks` pool runs each test file so.
    ...Object.fromEntries(["send", "_send", "disconnect", "_disconnect"].map((name) => [name,
      "IPC to the parent that forked this process: passes a message, takes no path"])),
  }),
  "worker_threads": Object.freeze({
    ...Object.fromEntries(["BroadcastChannel", "MessageChannel", "MessagePort", "getEnvironmentData",
      "isMarkedAsUntransferable", "markAsUncloneable", "markAsUntransferable", "moveMessagePortToContext",
      "postMessageToThread", "receiveMessageOnPort", "setEnvironmentData"].map((name) => [name,
      "passes messages or data between threads that already exist; reads nothing"])),
  }),
});

/**
 * Wrapped functions whose ESM binding `syncBuiltinESMExports` does NOT re-point, and what covers them instead.
 * Measured, not assumed: `node:test` is outside what it syncs, so `import { run } from "node:test"` keeps the
 * original while `require("node:test").run` is wrapped. `declared-walk-scope.test.ts` checks every other
 * wrapped function's ESM binding IS the wrapper.
 */
export const ESM_UNSYNCED = Object.freeze({
  test: Object.freeze({ run: "every ESM binding that can carry it -- named or namespace import, dynamic "
    + "import, named or `*` re-export -- is refused in a declarer's own source; a default import, `require` "
    + "and `getBuiltinModule` reach the wrapper" }),
});

/**
 * The builtins a declaring guard's import closure may use, each with why. Five have a surface that can read
 * or start something, and the exhaustiveness test checks each of their functions is wrapped or in
 * `NOT_WRAPPED`; the rest take no repository path at all. Anything else -- `node:sqlite` and `node:wasi` open
 * paths through no `fs` call -- is refused by `declared-walk-scope.test.ts`.
 */
export const DECLARER_BUILTINS = Object.freeze({
  fs: "every function checked by the exhaustiveness test", "fs/promises": "the same object as `fs.promises`",
  "child_process": "every function checked by the exhaustiveness test",
  "worker_threads": "every function checked by the exhaustiveness test",
  module: "every function checked by the exhaustiveness test", test: "every function checked by the exhaustiveness test",
  process: "a global; every function checked by the exhaustiveness test",
  assert: "compares values; no path", "assert/strict": "compares values; no path",
  buffer: "bytes in memory; no path", crypto: "hashes and ciphers over bytes it is handed; no path",
  events: "emitters; no path", os: "facts about the machine, not the repository", path: "string arithmetic",
  url: "string arithmetic", util: "formatting and types; no path",
});

/** @returns an absolute path, or null for a descriptor */
export function absoluteOf(target: unknown, base: string): string | null {
  let path = target;
  // #1398: A `node:` SPECIFIER NAMES A BUILTIN MODULE, NEVER A FILE. Under `rstest --coverage`, `@rstest/core`'s
  // bundled source-map support calls `fs.existsSync` on each stack frame's file name, and a Node internal frame's
  // is `node:internal/...`: resolved against the working directory, that string landed inside the repository, and
  // all five WALK_SCOPE consumers failed on four of them. Checked before `fileURLToPath`, which throws on a `node:` URL.
  const nodeSpecifier = (typeof path === "string" && path.startsWith("node:")) || (path instanceof URL && path.protocol === "node:");
  if (nodeSpecifier) return null;
  if (isFileUrl(path)) path = fileURLToPath(path);
  if (typeof path !== "string" && !Buffer.isBuffer(path)) return null; // a file descriptor: its open was seen
  return resolve(base, String(path));
}

/**
 * Whether `path` is a `file:` URL or a string naming one: either reads as a path through `fileURLToPath`.
 * @param path the target as it arrived
 * @returns whether the target is a file URL
 */
function isFileUrl(path: unknown): path is string | URL {
  return path instanceof URL || (typeof path === "string" && path.startsWith("file:"));
}

/**
 * The pathspecs a tree-reading subcommand was bounded to, or null when nothing trustworthy bounds it.
 *
 * `ls-files` takes pathspecs anywhere; `grep`'s first operand is its PATTERN, so only what follows `--` is a
 * path. Recorded by operand position, `git grep scripts` -- the word, searched for everywhere -- read as a
 * walk of `scripts/` and passed a declaration of it.
 */
export function gitPathspecs(subcommand: string, rest: string[]): string[] | null {
  if (subcommand !== "ls-files" && subcommand !== "grep") return null;
  const known = BOUNDED_OPTIONS[subcommand];
  const dashes = rest.indexOf("--");
  const before = dashes === -1 ? rest : rest.slice(0, dashes);
  const operands = [];
  for (let at = 0; at < before.length; at += 1) {
    if (!before[at].startsWith("-")) operands.push(before[at]);
    else if (known.valued.has(before[at])) at += 1;
    else if (!boundsNothingAway(known, before[at])) return null;
  }
  const after = dashes === -1 ? [] : rest.slice(dashes + 1);
  const pathspecs = subcommand === "ls-files" ? [...operands, ...after] : dashes === -1 ? null : after;
  // MAGIC names a set the path does not: `:(exclude)docs` and `:!docs` are everything EXCEPT docs.
  return pathspecs && !pathspecs.some((spec) => spec.startsWith(":")) ? pathspecs : null;
}

const boundsNothingAway = (known: typeof BOUNDED_OPTIONS["grep"], option: string) => known.flags.has(option)
  || known.inline.some((prefix) => option.startsWith(prefix))
  || (/^-[A-Za-z]+$/.test(option) && [...option.slice(1)].every((letter) => known.short.includes(letter)));

/**
 * The paths read while `run` runs, and only those -- how `declared-walk-scope.test.ts` proves each route is
 * seen. Tested against `readsSoFar()` instead, a path something else had already read would pass vacuously.
 */
export async function readsDuring(run: () => unknown): Promise<string[]> {
  const outer = STATE.observedReads;
  STATE.observedReads = new Set();
  return collectThenRestore(run, outer);
}

async function collectThenRestore(run: () => unknown, outer: typeof STATE.observedReads): Promise<string[]> {
  try {
    await run();
    return [...STATE.observedReads].sort();
  } finally {
    for (const path of STATE.observedReads) outer.add(path);
    STATE.observedReads = outer;
  }
}

/**
 * The remedy this refusal may honestly offer.
 *
 * Widening is a real remedy only for ordinary paths. `readsOutsideScope` refuses the `WHOLE_REPOSITORY`
 * marker whatever the scope, so no value of `WALK_SCOPE` covers one -- and a reader who followed the old
 * unconditional "widen to cover these" against a marker widened to the repository root and was refused
 * again, identically, with no hint the loop was by design (#2007, after #1968 paid that round).
 *
 * THE MIXED CASE IS DECIDED BY THE UNBOUNDED READ, not by branch order: a remedy has to clear EVERY path
 * in the list, and widening leaves the marker refused however far it is widened. So removal is the only
 * remedy that ends the refusal, and the message says what widening WOULD have covered rather than
 * pretending the ordinary paths are not there.
 *
 * Failing closed on a child process stays correct and is not what this softens: undeclared is unbounded,
 * which is the fail-safe direction `declared-walk-scope.test.ts` pins.
 */
export function remedyFor(outside: readonly string[]) {
  const narrower = "A declaration narrower than the walk is a guard that stops running on a diff that would fail it";
  const unboundedCount = outside.filter(isUnboundedRead).length;
  if (unboundedCount === 0) return `${narrower} -- widen WALK_SCOPE to cover these, or remove it.`;
  const ordinaryCount = outside.length - unboundedCount;
  const widenWouldCover = ordinaryCount === 0 ? ""
    : ` Widening would cover the other ${ordinaryCount} path(s) and leave the unbounded one(s) refused unchanged.`;
  return `${narrower} -- but the walk left the process for ${unboundedCount} of these, so nothing can bound `
    + `what it read there: NO value of WALK_SCOPE covers ${WHOLE_REPOSITORY}.${widenWouldCover}`
    + " Remove the declaration -- undeclared is unbounded, which is the safe direction.";
}

/**
 * The reads a declaration does not cover: outside the scope and outside the guard's own import closure.
 *
 * The closure is excluded because a change to it already selects the guard PRECISELY, whatever its scope --
 * reading its own imports is not a population, it is the guard's code.
 *
 * @param reads repo-relative
 *
 * @param scope repo-relative paths the declaration covers
 *
 * @param ownFiles repo-relative paths in the guard's import closure
 */
export function readsOutsideScope(reads: readonly string[], scope: readonly string[], ownFiles: ReadonlySet<string>) {
  return reads.filter((path) => isUnboundedRead(path) || (!ownFiles.has(path) && !inScope(path, scope)));
}

/**
 * A read `readsOutsideScope` refuses WHATEVER the scope: the marker is outside every subtree by construction.
 */
const isUnboundedRead = (path: string) => path.startsWith(WHOLE_REPOSITORY);

/** Every repo-relative path read since this module was imported. */
export function readsSoFar() {
  return [...STATE.observedReads].sort();
}
