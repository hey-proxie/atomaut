// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here, against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.
/**
 * WHICH CALLS THE `gh` READ CACHE TAKES FOR A WRITE.
 * A method that is not GET, or a body flag with no method (gh sends a POST), is still a write.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { host, HIT, type Host } from "./gh-read-cache.test.support.ts";
import type { NotWriteCase } from "./gh-read-cache-writes.e2e.types.ts";

const readOf = (h: Host) => h.call({}, "issue", "view", "7", "-R", "o/x");
const countOf = (h: Host) => h.calls().filter((c) => c === "issue view 7 -R o/x").length;

test("#4148: ANY write by this account drops the cache: the read after it goes to GitHub", async () => {
  const sandbox = host();
  await sandbox.call({}, "issue", "view", "7");
  const cached = await sandbox.call({}, "issue", "view", "7");
  assert.equal(cached.stdout, `${HIT}1\n`, "POSITIVE CONTROL: it was cached");
  await sandbox.call({}, "issue", "edit", "7", "--add-label", "x");
  const after = await sandbox.call({}, "issue", "view", "7");
  assert.equal(after.stdout, `${HIT}3\n`, "the read after the write is a new call");
  for (const write of [["pr", "merge", "1"], ["api", "-X", "PATCH", "repos/o/r/issues/1"], ["api", "repos/o/r/issues", "-f", "title=x"], ["auth", "login"], ["some-unknown-verb"]]) await assertWriteDropsCache(sandbox, write);
  await sandbox.call({}, "api", "graphql", "-f", "query=mutation { addLabel }");
  await sandbox.call({}, "issue", "view", "8");
  await sandbox.call({}, "api", "graphql", "-f", "query=mutation { addLabel }");
  const viewed = await sandbox.call({}, "issue", "view", "8");
  assert.equal(viewed.stdout.startsWith(HIT), true);
  assert.equal(sandbox.calls().filter((c) => c === "issue view 8").length, 2, "a graphql MUTATION is a write too");
});

test("#4148 part 6: a call that writes nothing to GitHub does not drop the cache: git-credential, and `api` with a named GET method", async () => {
  const notWrites: NotWriteCase[] = [
    { name: "auth git-credential get (the helper behind every git fetch and push)", args: ["auth", "git-credential", "get"] },
    { name: "api --method GET -f k=v", args: ["api", "--method", "GET", "-f", "k=v", "repos/o/x/issues"] },
    { name: "api -X GET", args: ["api", "-X", "GET", "repos/o/x/issues"] },
    { name: "api -XGET and a lower-case method", args: ["api", "-XGET", "--method=get", "repos/o/x/issues"] },
    { name: "api --method GET -F k=v", args: ["api", "repos/o/x/issues", "--method", "GET", "-F", "per_page=5"] },
  ];
  const stillWrites = [["api", "-X", "PATCH", "repos/o/x/issues/1"], ["api", "--method", "POST", "-f", "k=v", "repos/o/x/issues"], ["api", "repos/o/x/issues", "-f", "k=v"],
    ["api", "-X", "GET", "--input", "-", "repos/o/x/issues"], ["auth", "login"]];
  await Promise.all([assertCallsKeepCache(notWrites), assertWritesDropRead(stillWrites)]);
});

/** A `write` between two reads on `sandbox`: the entry the read before it left is gone. */
async function assertWriteDropsCache(sandbox: Host, write: string[]): Promise<void> {
  const before = sandbox.calls().length;
  await sandbox.call({}, ...write);
  await sandbox.call({}, "issue", "view", "7");
  assert.equal(sandbox.calls().length, before + 2, `${write.join(" ")}: the write and the re-read both ran`);
}

/** One host for the whole `table`, read once: after each call that writes nothing, the same read is still a hit. */
async function assertCallsKeepCache(table: NotWriteCase[]): Promise<void> {
  const sandbox = host();
  await readOf(sandbox);
  for (const notWrite of table) await assertCallKeepsCache(sandbox, notWrite);
}

async function assertCallKeepsCache(sandbox: Host, { name, args }: NotWriteCase): Promise<void> {
  await sandbox.call({}, ...args);
  const second = await readOf(sandbox);
  assert.equal(second.stdout, `${HIT}1\n`, `${name}: the second identical read is a cache hit`);
  assert.equal(countOf(sandbox), 1, `${name}: the read reached the stub once`);
}

/** One host for the whole `table`, read once: each write's re-read stores the entry the next write has to drop. */
async function assertWritesDropRead(table: string[][]): Promise<void> {
  const sandbox = host();
  await readOf(sandbox);
  for (const [index, commandArguments] of table.entries()) await assertWriteDropsRead(sandbox, commandArguments, index + 2);
}

async function assertWriteDropsRead(sandbox: Host, commandArguments: string[], reads: number): Promise<void> {
  await sandbox.call({}, ...commandArguments);
  await readOf(sandbox);
  assert.equal(countOf(sandbox), reads, `${commandArguments.join(" ")}: a write, and the read after it went to GitHub`);
}
