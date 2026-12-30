/**
 * NO TEST STARTS AN ENDLESS LOOP WITHOUT AN END OF ITS OWN (HEY-596). A test that fails or whose worker is killed runs no cleanup, so a loop such a test started runs until the computer restarts, one core each.
 *
 * It reads the test and fixture files that may start a program: `*.e2e.test.*`, `*.host.test.*`, `*.test.support.*`, `*fixture*` and the files `test-spawns.baseline.json` lists. It refuses a shell `while :`,
 * `while true`, `while [ 1 ]`, `while 1` or `until false` loop, a shell `until [ -e … ]` with no second way out, a Python `while True:`, and a JavaScript `for (;;)` or `while (true)` with an empty body.
 * A shell loop that is the command of `timeout <n> sh -c` ends with it. A loop whose condition can turn false by itself, such as `while [ -f hang ]` in a test's own folder, is accepted.
 * WHAT THIS CANNOT SEE: a loop put together from pieces, or one in a file of another name. It READS source as text and spawns nothing.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join, posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { stripComments } from "@hey-proxie/toolchain/lib/source-text";

import type { Sources } from "./endless-loops.types.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const FOLDERS = ["src", "plugins", "scripts", "ui/test"];
const READ = /\.(?:e2e|host)\.test\.|\.test\.support\.|fixture/;
const SCRIPT = /\.(?:ts|tsx|mts|cts|js|mjs|cjs|sh|py)$/;

/** A line break, written as it is or as an escape inside a string. */
const NEXT = String.raw`\s*(?:;|\n|\\n)\s*do\b`;
const SHELL = new RegExp(String.raw`(?:\bwhile\s+(?::|true|\[ 1 \]|1)|\buntil\s+false|\buntil\s+\[\s+-[ef]\s[^\]\n]*\])${NEXT}`, "g");
const OTHER = /\bwhile True:|(?:\bfor\s*\(\s*;\s*;\s*\)|\bwhile\s*\(\s*(?:true|1)\s*\))\s*(?:\{\s*\}|;)/g;
const UNDER_TIMEOUT = /\btimeout\s+\S+\s+sh\s+-c\s+\\?["']\s*$/;
/** A block comment that starts a line, whose line breaks are kept so that a line number still names its line. */
const BLOCK_COMMENT = /^\s*\/\*[\s\S]*?\*\//gm;

const lineAt = (text: string, index: number): number => text.slice(0, index).split("\n").length;

/**
 * What is said of each endless loop of `sources`. PURE.
 * @param sources the files read
 */
function refusals(sources: Sources): string[] {
  return Object.entries(sources).flatMap(([path, text]) => endlessLines(text).map((line) =>
    `${path}:${line}: an endless loop with no end of its own, which outlives a test that fails: count the rounds, read the clock or use \`timeout\``));
}

/**
 * The lines of `text` that start an endless loop, in order. PURE.
 * @param text the source of one file
 */
function endlessLines(text: string): number[] {
  const code = stripComments(text.replaceAll(BLOCK_COMMENT, (comment) => comment.replaceAll(/[^\n]/g, "")));
  const shell = code.matchAll(SHELL).filter((found) => !UNDER_TIMEOUT.test(code.slice(0, found.index))).toArray();
  const found = [...shell, ...code.matchAll(OTHER)];
  return found.map(({ index }) => lineAt(code, index)).toSorted((a, b) => a - b);
}

function testSources(): Sources {
  const baseline = readFileSync(join(ROOT, "test-spawns.baseline.json"), "utf8");
  const listed = new Set<string>(JSON.parse(baseline).files);
  const paths = FOLDERS.flatMap(filesUnder).filter((path) => !path.includes("node_modules/") && SCRIPT.test(path) && (READ.test(basename(path)) || listed.has(path)));
  return Object.fromEntries(paths.map((path) => [path, readFileSync(join(ROOT, path), "utf8")]));
}

/** Every file under `folder`, by its path from the repository root. */
function filesUnder(folder: string): string[] {
  const within = readdirSync(join(ROOT, folder), { recursive: true, encoding: "utf8" });
  return within.map((path) => posix.join(folder, path));
}

const REFUSED: Readonly<Record<string, string>> = {
  "while :": `spawn("sh", ["-c", "while :; do :; done"]);`,
  "while true": `const script = "while true; do sleep 1; done";`,
  "while [ 1 ]": String.raw`const script = "while [ 1 ]\ndo :; done";`,
  "while 1": "const script = `\nwhile 1\ndo :; done`;",
  "until false": `const script = "until false; do sleep 5; done";`,
  "a wait for a file": `const script = 'until [ -e "$0" ]; do sleep 0.02; done';`,
  "a wait for a regular file": `const script = 'until [ -f "$0" ]; do sleep 0.02; done';`,
  "a Python loop": "const READER = `\nwhile True:\n    pass\n`;",
  "an empty for": "for (;;) {}",
  "a for with no body": "for (;;);",
  "an empty while (true)": "while (true) { }",
  "an empty while (1)": "while (1) {}",
};

const ACCEPTED: Readonly<Record<string, string>> = {
  "under timeout": `const script = \`timeout \${SECONDS} sh -c 'while :; do :; done' & wait\`;`,
  "a count of rounds": `const script = "n=0; while [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done";`,
  "a clock": `const script = "while [ $(date +%s) -lt $end ]; do :; done";`,
  "a wait with a second way out": `const script = 'until [ -e "$0" ] || [ $n -ge 3000 ]; do sleep 0.02; done';`,
  "while a file is there": "const script = `while [ -f hang ]; do sleep 0.05; done`;",
  "a generator": "while (true) yield count++;",
  "a loop with a body": "for (;;) { if (done()) return; }",
  "a deadline": "while (Date.now() < deadline) {}",
  "a comment": "// while :; do :; done\n/* for (;;) {} */",
};

test("HEY-596: each endless form is refused", () => {
  for (const [form, text] of Object.entries(REFUSED)) assert.equal(endlessLines(text).length, 1, form);
});

test("HEY-596: a loop with an end of its own, or in a comment, is accepted", () => {
  for (const [form, text] of Object.entries(ACCEPTED)) assert.deepEqual(endlessLines(text), [], form);
});

test("HEY-596: a refusal names the file and the line, and says what to do", () => {
  const sources = { "src/a.e2e.test.ts": "/**\n * Above.\n */\n\nfor (;;) {}\n" };
  assert.deepEqual(refusals(sources), ["src/a.e2e.test.ts:5: an endless loop with no end of its own, which outlives a test that fails: count the rounds, read the clock or use `timeout`"]);
});

test("HEY-596: it reads the end-to-end, host, support, fixture and listed test files", () => {
  const read = Object.keys(testSources());
  for (const path of [
    "src/packaging/suite-slots/suite-slot-idle.e2e.test.ts", "src/ticket-mode/host-pressure/pressure-watch/watch.host.test.ts", "src/packaging/suite-slots/suite-slot-idle.test.support.ts",
    "src/packaging/suite-slots/suite-slot-idle-leftovers-fixture.ts", "src/ci/ci-health-liveness.test.ts", "plugins/github/calls/event-listen.e2e.test.ts",
  ]) assert.ok(read.includes(path), path);
});

test("HEY-596: no test or fixture starts an endless loop", () => {
  assert.deepEqual(refusals(testSources()), []);
});
