/**
 * `afterEach` and `after` come from `node:test` as an ESM import, deliberately: under rstest the resolve hook redirects an ESM `node:test` to
 * rstest's hooks and does not redirect `require`.
 *
 * NOT FOR A TEST THAT RUNS ITS CASES CONCURRENTLY: `afterEach` would remove a directory a sibling case is still using. A file that must takes its own `t.after`.
 */
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach } from "node:test";

import type { DirectoryRemover, PendingWrite } from "./temporary-fixture.types.ts";

const perTest = new Set<string>();
const perFile = new Set<string>();
const pendingWrites = new Set<PendingWrite>();

/**
 * Has each test's directories removed only once `settled` has: for work a test starts, does not wait for, and that writes into one of them.
 * @param settled resolves once that work has written what it will
 */
export const beforeRemoval = (settled: PendingWrite): void => { pendingWrites.add(settled); };

/**
 * `rmSync`'s own retries, for an EBUSY, ENOTEMPTY or EPERM it sees. A late writer in the tree, such as a `git` the test spawned, is not always seen:
 * `rmSync` can return normally, without retrying or throwing, and leave the directory. `assertGone` covers that.
 */
const RETRIES = { maxRetries: 5, retryDelay: 100 };

/**
 * Runs on the process's exit, for a fork that ends before `after`: `exit` runs synchronously, so it removes what is still registered, and a killed fork still leaves its directory.
 * @param made the directories still registered to remove
 */
function removeAllQuietly(made: Set<string>): void {
  try { removeAll(made); } catch {
    // the exit fallback has nowhere to report to; the teardown names what is left
  }
}

/**
 * Each directory is attempted whatever the one before did, since a removal that threw at the first failure ended the hook with the rest untried.
 * A directory that cannot be removed stays in `made` for the exit fallback, and the failures are thrown together, naming each path.
 * @param made the directories to remove, and the ones that could not be removed once this returns
 * @param remove what removes one directory; a test passes its own to make a removal fail
 */
export function removeAll(made: Set<string>, remove?: DirectoryRemover): void {
  const failures: string[] = [];
  for (const directory of made) {
    try {
      removeOneFixtureDirectory(directory, remove);
      made.delete(directory);
    } catch (error) {
      failures.push(`${directory}: ${(error as NodeJS.ErrnoException).code ?? String(error)}`);
    }
  }
  if (failures.length > 0) throw new Error(`temporary-fixture: could not remove ${failures.length} test director${failures.length === 1 ? "y" : "ies"}: ${failures.join("; ")}`);
}

function removeOneFixtureDirectory(directory: string, remove?: DirectoryRemover): void {
  if (remove) remove(directory);
  else rmSync(directory, { recursive: true, force: true, ...RETRIES });
  assertGone(directory);
}

/**
 * Throws when `directory` outlived its removal, so `afterEach` fails the test that made it instead of the leak showing only at the run's end.
 * @param directory the directory just removed
 */
function assertGone(directory: string): void {
  const left = entriesLeft(directory);
  if (left) throw new Error(`still there after its removal, ${left.length === 0 ? "empty" : `holding ${left.join(", ")}`}`);
}

/**
 * One read, so the directory cannot go between a check that it exists and its listing.
 * @param directory the directory to list
 * @returns what it holds, or `undefined` when it is gone
 */
function entriesLeft(directory: string): string[] | undefined {
  try {
    return readdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

afterEach(async () => {
  await Promise.all([...pendingWrites].map((settled) => settled()));
  removeAll(perTest);
});
after(() => {
  const failures: unknown[] = [];
  for (const made of [perTest, perFile]) {
    try { removeAll(made); } catch (error) { failures.push(error); }
  }
  if (failures.length > 0) throw new Error(failures.map((error) => (error as Error).message).join("; "));
});

process.once("exit", () => { removeAllQuietly(perTest); removeAllQuietly(perFile); });

/**
 * A fresh directory under the system temp directory, removed after the test that made it.
 * `temporaryDirectory` is `mkdtempSync` plus the removal, so a test cannot make one without registering it. The removal runs in `afterEach`, so a killed run leaves at most the directory in flight.
 * @param prefix what a reader of `/tmp` sees if the removal ever fails
 * @param parent the directory to make it in instead of the system's, removed with it either way
 */
export function temporaryDirectory(prefix: string, parent = tmpdir()): string {
  const directory = mkdtempSync(join(parent, prefix));
  perTest.add(directory);
  return directory;
}

/**
 * A fresh directory removed once, when the file's last test is done: for one every test in the file shares.
 * It is made at import time or in a `before`, so `afterEach` would take it from under the second test; it goes in `after`.
 * @param prefix what a reader of `/tmp` sees if the removal ever fails
 */
export function temporaryDirectoryForFile(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  perFile.add(directory);
  return directory;
}
