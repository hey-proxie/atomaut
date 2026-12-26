// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here, against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.
/**
 * WHICH REPOSITORY'S READS A WRITE DROPS from the `gh` read cache.
 * A call that names no repository may have changed any repository, so a write like that drops every read.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { host, HIT, type Host } from "./gh-read-cache.test.support.ts";
import type { WriteCase } from "./gh-read-cache-repositories.types.ts";

const readOf = (h: Host, repository: string) => h.call({}, "issue", "view", "7", "-R", repository);
const countOf = (h: Host, repository: string) => h.calls().filter((c) => c === `issue view 7 -R ${repository}`).length;

test("#4148 part 6: a write to repository X drops X's reads and leaves Y's; a write that names no repository drops both", async () => {
  const writes: WriteCase[] = [
    { name: "issue edit -R o/x", env: {}, args: ["issue", "edit", "7", "-R", "o/x", "--add-label", "l"] },
    { name: "issue edit with GH_REPO=o/x", env: { GH_REPO: "o/x" }, args: ["issue", "edit", "7", "--add-label", "l"] },
    { name: "api -X PATCH repos/o/x/...", env: {}, args: ["api", "-X", "PATCH", "repos/o/x/issues/1", "-f", "state=closed"] },
    { name: "api -X PATCH /repos/O/X/... (a leading slash, and GitHub's names are case-insensitive)", env: {}, args: ["api", "-X", "PATCH", "/repos/O/X/issues/1"] },
    { name: "a graphql mutation with GH_REPO=o/x", env: { GH_REPO: "o/x" }, args: ["api", "graphql", "-f", "query=mutation { addLabelsToLabelable }"] },
  ];
  const unnamed = [["issue", "edit", "7", "--add-label", "l"], ["api", "-X", "PATCH", "user"], ["api", "graphql", "-f", "query=mutation { x }"], ["some-unknown-verb"]];
  await Promise.all([assertWritesDropOnlyTheirRepository(writes), assertUnnamedWritesDropBoth(unnamed)]);
  const unknown = host();
  await unknown.call({}, "issue", "view", "7");
  await unknown.call({}, "issue", "edit", "7", "-R", "o/x", "--add-label", "l");
  await unknown.call({}, "issue", "view", "7");
  assert.equal(unknown.calls().filter((c) => c === "issue view 7").length, 2, "a read naming no repository is dropped by a write to a named one");
});

/** One host for the whole `table`, both repositories read once: each write's re-read of X stores the entry the next one has to drop. */
async function assertWritesDropOnlyTheirRepository(table: WriteCase[]): Promise<void> {
  const sandbox = await bothRead();
  for (const [index, write] of table.entries()) await assertWriteDropsOnlyItsRepository(sandbox, write, index + 2);
}

async function bothRead(): Promise<Host> {
  const sandbox = host();
  await readOf(sandbox, "o/x");
  await readOf(sandbox, "o/y");
  return sandbox;
}

async function assertWriteDropsOnlyItsRepository(sandbox: Host, { name, env, args }: WriteCase, readsOfX: number): Promise<void> {
  await sandbox.call(env, ...args);
  const rereadOfY = await readOf(sandbox, "o/y");
  assert.equal(rereadOfY.stdout.startsWith(HIT), true);
  assert.equal(countOf(sandbox, "o/y"), 1, `${name}: repository Y's cached read is still a hit`);
  await readOf(sandbox, "o/x");
  assert.equal(countOf(sandbox, "o/x"), readsOfX, `${name}: repository X's read was dropped and went to GitHub`);
}

async function assertUnnamedWritesDropBoth(table: string[][]): Promise<void> {
  const sandbox = await bothRead();
  for (const [index, arguments_] of table.entries()) await assertUnnamedWriteDropsBoth(sandbox, arguments_, 2 * (index + 2));
}

async function assertUnnamedWriteDropsBoth(sandbox: Host, arguments_: string[], reads: number): Promise<void> {
  await sandbox.call({}, ...arguments_);
  await readOf(sandbox, "o/x");
  await readOf(sandbox, "o/y");
  assert.equal(countOf(sandbox, "o/x") + countOf(sandbox, "o/y"), reads, `${arguments_.join(" ")}: names no repository, so both X and Y were read again`);
}
