// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the source is read off disk; no module is imported and nothing is spawned
/**
 * It does not scan a module outside `src/ticket-mode/` and `plugins/` that the board thread imports (`src/install/`, `src/wake/`, `src/lib/`): the run-time ledger sees those, since every synchronous call of `HOLD_MS` or more is a line of the journal (`blocking-ledger.ts`). `scripts/loop-load.ts` fails on any hold of the board thread under its slow stand-ins.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { withoutTestSupport } from "../../lib/source-reading/test-support-files.ts";
import type { Allowed } from "./board-thread-sync-guard.types.ts";

const CHECKOUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SCANNED = ["src/ticket-mode", "plugins"];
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
