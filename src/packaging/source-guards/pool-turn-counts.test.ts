/**
 * NO POOL TEST WAITS FOR ITS POOL BY COUNTING TURNS OF THE LOOP (HEY-537). A count of turns is a guess at how long the pool's work takes: too few on a busy host, and the test removes its state folder while the work still writes there.
 * The signal is `poolWorkSettled()`, or `until` where a test holds work part-way (`pool-settle/pool-settled-fixture.ts`).
 *
 * A POOL FILE is a test or a fixture that takes `createPool`, or imports a fixture that is itself a pool file. In such a file `setImmediate` appears only inside `until`, or the file is named below with why its turn waits for no pool.
 * WHAT THIS CANNOT SEE: a count of turns made of `setTimeout` or of awaited promises. This file READS source as text and spawns nothing.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { stripComments } from "@hey-proxie/toolchain/lib/source-text";

import type { Sources } from "./pool-turn-counts.types.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** The files whose turn is not a wait for the pool's work, each with why. */
const EXEMPT: Readonly<Record<string, string>> = {
  "src/ticket-mode/pool/pool-close.test.ts": "its one turn shows that `closesSettled` is still waiting on a held close, over a context with no pool",
  "src/ticket-mode/pool/tickets/batch-runs-and-outcome-watch.test.ts": "its fake tracker answers a read of blockers some turns after the order is recorded, to make the two race",
  "src/ticket-mode/pool/work-under-way.test.ts": "its turn lets the register hear the end of the work a case holds, to see which wait has not ended",
  "src/ticket-mode/run-scope/cap-pane.test.ts": "its fake `busctl` answers a turn later, so that a start which did not wait for it would be seen first",
};

const TEST_OR_FIXTURE = /(?:\.test|fixture|\.test\.support)\.ts$/;
const IMPORT = /^(?:import|export)\s[^;]*?from\s+["'](\.[^"']+)["']/gms;
const TAKES_CREATE_POOL = /^import\s+\{[^}]*\bcreatePool\b[^}]*\}\s+from\s+["'][^"']*pool\.ts["']/ms;
const UNTIL = /^export async function until\b.*?^\}/ms;

/**
 * The pool files of `sources` that wait on `setImmediate` outside `until`. PURE.
 * @param sources the test and fixture files
 */
function countingTurns(sources: Sources): string[] {
  return [...poolFiles(sources)].filter((path) => /\bsetImmediate\b/.test(stripComments(sources[path].replace(UNTIL, "")))).toSorted((a, b) => a.localeCompare(b));
}

/**
 * The paths of `sources` that are pool files. PURE.
 * @param sources the test and fixture files
 */
function poolFiles(sources: Sources): ReadonlySet<string> {
  const found = new Set(Object.keys(sources).filter((path) => TAKES_CREATE_POOL.test(sources[path])));
  for (let before = -1; before !== found.size;) {
    before = found.size;
    addImporting(sources, found);
  }
  return found;
}

/**
 * Adds to `found` the files of `sources` that import one of them.
 * @param sources the test and fixture files
 * @param found the pool files known so far
 */
function addImporting(sources: Sources, found: Set<string>): void {
  const importing = Object.keys(sources).filter((path) => doesImportAny(path, sources[path], found));
  for (const path of importing) found.add(path);
}

/**
 * Whether the file at `path`, holding `text`, imports one of `files`. PURE.
 * @param path the file's path
 * @param text its source
 * @param files the paths looked for
 */
function doesImportAny(path: string, text: string, files: ReadonlySet<string>): boolean {
  return text.matchAll(IMPORT).some(([, to]) => files.has(posix.join(posix.dirname(path), to)));
}

function testSources(): Sources {
  const paths = readdirSync(join(ROOT, "src"), { recursive: true, encoding: "utf8" }).map((path) => posix.join("src", path)).filter((path) => TEST_OR_FIXTURE.test(path));
  return Object.fromEntries(paths.map((path) => [path, readFileSync(join(ROOT, path), "utf8")]));
}

test("HEY-537: a counted loop in a file that reaches a pool through a fixture is refused, and the fixture's own `until` is not", () => {
  const sources: Sources = {
    "src/a/pool-settled-fixture.ts": 'import { createPool } from "../pool.ts";\nexport async function until(): Promise<void> {\n  await new Promise((resolve) => setImmediate(resolve));\n}\n',
    "src/a/run-fixture.ts": 'export { until } from "./pool-settled-fixture.ts";\n',
    "src/b/counted.test.ts": 'import { until } from "../a/run-fixture.ts";\nfor (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));\n',
    "src/b/no-pool.test.ts": "await new Promise((resolve) => setImmediate(resolve));\n",
  };
  assert.deepEqual(countingTurns(sources), ["src/b/counted.test.ts"]);
});

test("HEY-537: no pool test or fixture waits on a turn of the loop, but for the files named with their reason", () => {
  assert.deepEqual(countingTurns(testSources()), Object.keys(EXEMPT).toSorted((a, b) => a.localeCompare(b)));
});
