/**
 * It holds two things. The spawns and herdr calls of `src/ticket-mode/` and `plugins/` are each listed below. And every module the board loads, wherever it is, is held to a count of its synchronous disk, program and SQLite calls (`blocking-calls.baseline.json`, `fileCalls`), which only goes down (HEY-490). A count is of the module's own calls: a new call of another module's synchronous function adds none, and the hold lines of the journal name such a hold (`loop-holds/`).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { defaultCatalog } from "../../plugins/registry.ts";
import { BASELINE_FILE, baselineIn } from "../../packaging/blocking-calls/blocking-calls-growth-fixture.ts";
import { walkImports } from "./import-walk.test.support.ts";
import { callCounts, judgeCounts, synchronousCalls } from "./synchronous-calls.test.support.ts";
import { fileURLToPath } from "node:url";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { withoutTestSupport } from "../../lib/source-reading/test-support-files.ts";
import type { Allowed } from "./board-thread-sync-guard.types.ts";

const CHECKOUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SCANNED = ["src/ticket-mode", "plugins"];
/** The folders whose modules the walk may reach. They are listed, so a change to any of them selects this test (`check:changed`). */
const WALKED = ["src", "plugins"];
/** The board thread, the request thread and the page service, which answers the pages' requests; each bundled plugin's entry, which the board activates, joins them. */
const THREADS = ["src/ticket-mode/server.ts", "src/ticket-mode/request-thread.ts", "src/ticket-mode/ui-server.ts"];
const SYNCHRONOUS = /\b(?:spawnSync|execFileSync|execSync)\s*\(|\bctx\.herdr\(|\bherdrRun\(|\b(?:readAgents|openPane|closedNote)\(/;
const TEST_FILE = /\.test\.tsx?$|\.test\.support\.ts$/;
/**
 * The figure's threshold: the board is well under this many holds an hour (A11-366). The figure is the number of synchronous calls of `HOLD_MS` or more the board thread made in the last hour, as `/api/health` shows it.
 */
const FIGURE_PER_HOUR = 10;

/** The other process a call runs in is not the board thread's: such a call costs the board thread nothing, so its bound is 0. */
const OWN_PROCESS = "none: it runs in a process of its own";

/**
 * The synchronous calls that stay in `src/ticket-mode/` and `plugins/`, by file from the checkout's root. Each call is listed with the loop that runs it and a rate in events an hour: "this is rare" is no number the figure can hold.
 */
const ALLOWED: Readonly<Record<string, readonly Allowed[]>> = {
  "plugins/linear/key.ts": [{ call: "execFileSync(\"security\"", loop: "the Linear plugin's activation, once, on macOS only", perHour: 0,
    reason: "the macOS keychain's `security`, read once as the Linear key is, before the instance listens; this host runs Linux, where the key is a file" }],
  "src/ticket-mode/hook.ts": [
    { call: "execFileSync(process.execPath", loop: OWN_PROCESS, perHour: 0,
      reason: "`ticket:hook`, the Stop and PreToolUse hook every worker runs under: Claude Code starts it as a process per hook call, and it asks the board's `ticket:pull-now` for a pull request's head" },
    { call: "return execFileSync(\"git\", commandArguments", loop: OWN_PROCESS, perHour: 0,
      reason: "`ticket:hook` reads the default branch of the worker's tree when a pull request command names a `--base` (HEY-184), in the hook's own process" },
  ],
  "src/ticket-mode/review-command.ts": [{ call: "herdrRun(a, 30_000)", loop: OWN_PROCESS, perHour: 0, reason: "`ticket:review`, a command run by hand or by a script; the instance's reviewers are the pool's (`pool-reviewers.ts`)" }],
  "src/ticket-mode/ui-server.ts": [{ call: "execFileSync(\"open\", [url])", loop: "the page service's start, once, on macOS only", perHour: 0,
    reason: "`open` the browser as the page service starts listening; `request-thread-guard.test.ts` lists the same call, and this host runs Linux" }],
  "src/ticket-mode/plugin-settings/plugin-contract.ts": [{ call: "execFileSync(\"sh\"", loop: "the contract check of the plugins, at the instance's start and on a Plugins read of the board thread", perHour: 1,
    reason: "`command -v` for each command a plugin's contract names, about 5 ms; the request thread hands the Plugins and Settings reads its own (`request-thread-guard.test.ts`), so only an instance's start asks" }],
  "src/ticket-mode/pool/pool-herdr.ts": [{ call: "herdrRun(commandArguments, timeoutMs)", loop: "the default of the synchronous `ctx.herdr`, which no call of the board thread asks since `pool-resume.ts` prompts over `herdrCall` (A11-433)", perHour: 0,
    reason: "the seam itself, not a call: `server.ts` hands it to the reviewers' reading before activation, which this guard does not scan, and a test hands the context its own" }],
};

/**
 * Whether a line is only a comment.
 * @param line one line of a source file
 */
const isCommentOnly = (line: string): boolean => /^\s*(?:\/\/|\*|\/\*)/.test(line);

/** The scanned files, from the checkout's root. A fixture only tests import never runs on the board thread; one a product file imports is scanned like the product. */
const boardSources = (): string[] => withoutTestSupport(SCANNED.flatMap(sourcesUnder).map((path) => join(CHECKOUT, path))).map((path) => relative(CHECKOUT, path));

/** The lines of each scanned file that make a synchronous call, by file: the line's text. */
function hits(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const file of boardSources()) {
    const lines = readFileSync(join(CHECKOUT, file), "utf8").split("\n").filter((line) => !isCommentOnly(line) && SYNCHRONOUS.test(line));
    if (lines.length > 0) found.set(file, lines);
  }
  return found;
}

/**
 * Every source file under `directory`, from the checkout's root: not a test, not `node_modules`.
 * @param directory the folder to search, from the checkout's root
 */
function sourcesUnder(directory: string): string[] {
  return readdirSync(join(CHECKOUT, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourcesUnder(path);
    return entry.name.endsWith(".ts") && !TEST_FILE.test(entry.name) ? [path] : [];
  });
}

test("the board thread's code makes no synchronous spawn or herdr call but the ones listed here, each with its loop and a rate", () => {
  const unlisted: string[] = [];
  for (const [file, lines] of hits()) {
    const unlistedLines = lines.filter((each) => (ALLOWED[file] ?? []).every(({ call }) => !each.includes(call)));
    for (const line of unlistedLines) unlisted.push(`${file}: ${line.trim().slice(0, 120)}`);
  }
  assert.deepEqual(unlisted, [], "a synchronous call holds the board thread for as long as it takes: make it asynchronous (`ctx.herdrCall`, `realExecAsync`, the code host's promise operations), or list it with the loop that runs it and a rate");
});

test("every call listed here is still made, so the list says only what is true", () => {
  const found = hits();
  const gone = Object.entries(ALLOWED).flatMap(([file, entries]) => entries.filter(({ call }) => (found.get(file) ?? []).every((line) => !line.includes(call))).map(({ call }) => `${file}: ${call}`));
  assert.deepEqual(gone, []);
});

test("every listed call has a loop, a reason and a rate, and the rates together stay under the figure the board watches", () => {
  const entries = Object.entries(ALLOWED).flatMap(([file, listed]) => listed.map((each) => ({ file, ...each })));
  for (const { file, call, loop, reason, perHour } of entries) {
    assert.ok(loop.length > 0 && reason.length > 0, `${file}: ${call} names its loop and its reason`);
    assert.ok(Number.isSafeInteger(perHour) && perHour >= 0, `${file}: ${call} has a rate in events an hour`);
  }
  const total = entries.reduce((sum, { perHour }) => sum + perHour, 0);
  assert.ok(total < FIGURE_PER_HOUR, `the listed calls may hold the board thread ${total} times an hour in all, and the board is well only under ${FIGURE_PER_HOUR}`);
});

test("a one-off command or another process is listed as costing the board thread nothing", () => {
  const ownProcess = Object.entries(ALLOWED).flatMap(([file, listed]) => listed.filter(({ loop }) => loop === OWN_PROCESS).map(() => file));
  assert.deepEqual(ownProcess.toSorted(compareCodeUnits), ["src/ticket-mode/hook.ts", "src/ticket-mode/hook.ts", "src/ticket-mode/review-command.ts"]);
  for (const file of ownProcess) assert.ok(ALLOWED[file].every(({ perHour }) => perHour === 0));
});

/** The synchronous calls of each module the board loads in this checkout. */
function boardCallCounts(): Record<string, number> {
  const listed = new Set(WALKED.flatMap((directory) => readdirSync(join(CHECKOUT, directory), { recursive: true, encoding: "utf8" }).map((path) => join(directory, path))));
  const read = (file: string): string | null => (listed.has(file) ? readFileSync(join(CHECKOUT, file), "utf8") : null);
  return callCounts(walkImports(boardSeeds(), { read }).reached, read);
}

/** The entry modules the board's timers and requests run from. */
function boardSeeds(): string[] {
  const entries = defaultCatalog().plugins.filter((plugin) => plugin.dir !== null && plugin.entry !== null).map((plugin) => relative(CHECKOUT, join(plugin.dir!, plugin.entry!)));
  return [...THREADS, ...entries];
}

test("no module the board's timers or requests run makes more synchronous calls than the baseline lists, and none that it does not list makes any", () => {
  const { over, unneeded } = judgeCounts(boardCallCounts(), baselineIn(CHECKOUT).fileCalls ?? {});
  assert.deepEqual(over, [], "a synchronous disk, program or SQLite call holds the board thread for as long as it takes: use `node:fs/promises`, `execFile` or a worker thread");
  assert.deepEqual(unneeded, [], `${BASELINE_FILE} lists more calls than these modules make: lower each count, or take the module out, so that it cannot gain them back`);
});

test("the walk reaches the board's own modules, the shared ones and the plugins, so the counts are not of an empty set", () => {
  const reached = Object.keys(boardCallCounts());
  for (const file of ["src/ticket-mode/queue-store/database.ts", "src/ticket-mode/run-environment/bounded-removal.ts", "src/ticket-mode/ui-server.ts", "plugins/linear/key.ts"]) assert.ok(reached.includes(file), file);
  assert.ok(reached.some((file) => file.startsWith("src/lib/")), "a module of src/lib/");
});

/**
 * The counts of a repository in memory, walked from the board's entry, against what its baseline lists.
 * @param files the repository's modules, by path, each with its text
 * @param listed the counts its baseline lists
 */
function judgeMemory(files: Readonly<Record<string, string>>, listed: Readonly<Record<string, number>>) {
  const read = (file: string): string | null => (Object.hasOwn(files, file) ? files[file]! : null);
  return judgeCounts(callCounts(walkImports(["src/ticket-mode/server.ts"], { read }).reached, read), listed);
}

const ONE_READ = 'import { readFileSync } from "node:fs";\nexport const one = () => readFileSync("a");\n';

test("NEGATIVE CONTROL: a new readFileSync in a listed module fails, naming the module", () => {
  const listed = { "src/ticket-mode/server.ts": 1 };
  assert.deepEqual(judgeMemory({ "src/ticket-mode/server.ts": ONE_READ }, listed), { over: [], unneeded: [] }, "CONTROL: what is listed passes");
  const second = `${ONE_READ}export const two = () => readFileSync("b");\n`;
  assert.deepEqual(judgeMemory({ "src/ticket-mode/server.ts": second }, listed).over, ["src/ticket-mode/server.ts: 2 synchronous calls, 1 listed"]);
});

test("NEGATIVE CONTROL: a new module with a synchronous call, reached only through src/lib/, fails", () => {
  const files = {
    "src/ticket-mode/server.ts": 'import { through } from "../lib/through.ts";\nthrough();\n',
    "src/lib/through.ts": 'export const through = () => import("./new.ts");\n',
    "src/lib/new.ts": ONE_READ,
    "src/lib/unreached.ts": ONE_READ,
  };
  assert.deepEqual(judgeMemory(files, {}).over, ["src/lib/new.ts: 1 synchronous calls, 0 listed"]);
});

test("a count higher than its module needs, or of a module no longer reached, fails", () => {
  const listed = { "src/ticket-mode/server.ts": 2, "src/lib/gone.ts": 1 };
  assert.deepEqual(judgeMemory({ "src/ticket-mode/server.ts": ONE_READ }, listed).unneeded, ["src/ticket-mode/server.ts: 2 listed, 1 made", "src/lib/gone.ts: 1 listed, 0 made"]);
});

test("a module with no call is not counted, and a seed with no file is not reached", () => {
  const files: Readonly<Record<string, string>> = { "src/ticket-mode/server.ts": 'import "./quiet.ts";\nimport "./gone.ts";\n', "src/ticket-mode/quiet.ts": "export const quiet = 1;\n" };
  const read = (file: string): string | null => (Object.hasOwn(files, file) ? files[file]! : null);
  const { reached } = walkImports(["src/ticket-mode/server.ts"], { read });
  assert.deepEqual([...reached], ["src/ticket-mode/server.ts", "src/ticket-mode/quiet.ts"]);
  assert.deepEqual(callCounts(reached, read), {});
});

/** Each way a synchronous call is written, with how many it is. */
const COUNTED: Readonly<Record<string, readonly [string, number]>> = {
  "a named import and two calls": ['import { existsSync } from "node:fs";\nexistsSync("a");\nexistsSync("b");\n', 2],
  "a renamed one": ['import { spawnSync as run } from "child_process";\nrun("ls");\n', 1],
  "one put in an object": ['import { readFileSync } from "node:fs";\nexport const deps = { readFileSync };\n', 1],
  "a call through the default import": ['import fs from "node:fs";\nfs.statSync("a");\n', 1],
  "a call through a namespace": ['import * as cp from "node:child_process";\ncp.execSync("ls");\n', 1],
  "a required module": ['const fs = require("fs");\nfs.rmSync("a");\n', 1],
  "a name taken from an awaited import": ['const { rmSync: remove } = await import("node:fs");\nremove("a");\n', 1],
  "a call on the import itself": ['(await import("node:fs")).rmSync("a");\n', 1],
  "a re-export": ['export { readFileSync, promises } from "node:fs";\n', 1],
  "a database opened and read": ['import { DatabaseSync } from "node:sqlite";\nconst database = new DatabaseSync("a");\ndatabase.exec("BEGIN");\ndatabase.prepare("SELECT 1").get();\n', 3],
  "the trace index's statement and a held database": ['view.statement("SELECT 1").get();\nindex.db.exec("DELETE");\nthis.#db.exec(SCHEMA);\n', 3],
  "calls through an injected fs": ['export const added = (fs: LinkFs) => { fs.readdirSync("/"); fs.rmSync("/x"); };\n', 2],
  "names taken from an injected fs": ['export const added = ({ readdirSync, rmSync: remove }: LinkFs) => { readdirSync("/"); remove("/x"); };\n', 2],
  "a directory stream's reads": ['stream.readSync();\nstream.closeSync();\n', 2],
  "a defaulted seam and each call through it": ['import { execFileSync } from "node:child_process";\nexport const go = (run = execFileSync) => { run("a"); run("b"); };\n', 3],
  "a destructured default and its call": ['import { readFileSync } from "node:fs";\nexport const go = ({ read = readFileSync }) => read("a");\n', 2],
  "a defaulted seam taken from the module": ['import * as cp from "node:child_process";\nexport const go = (run = cp.execFileSync) => run("a");\n', 2],
  "an import passed on by the module": ['import { readFileSync } from "node:fs";\nexport { readFileSync };\n', 1],
  "a renamed re-export beside a type": ['export { type rmSync, readFileSync as read } from "node:fs";\n', 1],
  "a database closed": ['database.close();\nthis.#db.close();\n', 2],
  "a plugin's synchronous program runner": ['export const who = (dependencies) => dependencies.exec("which", ["gh"]);\n', 1],
};

/** What holds no thread, or is no call at all. */
const NOT_COUNTED: Readonly<Record<string, string>> = {
  "the asynchronous forms": 'import { readFile } from "node:fs/promises";\nimport { execFile } from "node:child_process";\nimport { promises } from "node:fs";\nawait readFile("a");\nexecFile("ls");\npromises.stat("a");\n',
  "a comment and a string": '// readFileSync("a")\nimport { readFileSync } from "node:fs";\n/** readFileSync("b") */\nexport const name = "readFileSync";\n',
  "a type": 'import { readFileSync, type StatSyncOptions } from "node:fs";\nimport type { DatabaseSync } from "node:sqlite";\nexport type Read = typeof readFileSync;\n',
  "a property named for one": 'export const other = { readFileSync: 1 };\n',
  "a prepare that is given no SQL, and another thing closed": 'await ports.prepare();\nserver.close();\n',
  "a regular expression's exec": 'export const match = (text) => [/a/.exec(text), PATTERN.exec(text)];\n',
  "a type's members": 'export interface Seams { readFileSync(): void }\nexport type Other = { rmSync(): void };\n',
  "a string that names one, as a default": 'export const named = ({ name = "readFileSync" }) => name;\n',
  "declarations that only carry the name": 'class Fake { readFileSync() {} rmSync = 1 }\nfunction existsSync() {}\nconst statSync = 1;\n',
  "exports that pass on no call by name": 'export * from "node:fs";\nexport * as disk from "node:fs";\nexport type { rmSync } from "node:fs";\n',
  "another module's Sync": 'import { gzipSync } from "node:zlib";\ngzipSync("a");\n',
};

test("each form of a synchronous call is counted, and nothing else", () => {
  for (const [form, [text, count]] of Object.entries(COUNTED)) assert.equal(synchronousCalls("a.ts", text), count, form);
  for (const [form, text] of Object.entries(NOT_COUNTED)) assert.equal(synchronousCalls("a.ts", text), 0, form);
});
