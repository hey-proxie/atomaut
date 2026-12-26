// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here, against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.
/**
 * WHAT THE `gh` READ CACHE ANSWERS FROM DISK. The tick's snapshot and the verdicts are in `gh-read-cache-snapshot.e2e.test.ts`, what a write drops in
 * `gh-read-cache-writes.e2e.test.ts` and which repository's reads it drops in `gh-read-cache-repositories.e2e.test.ts`.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { host, HIT, type Host } from "./gh-read-cache.test.support.ts";

const MAX_TTL = 30;

test("#4148: an identical read inside N seconds is answered from disk: same bytes, no second call, nothing on stderr, a `cache` line in the ledger", async () => {
  const sandbox = host();
  const first = await sandbox.call({}, "pr", "list", "--json", "number");
  const second = await sandbox.call({}, "pr", "list", "--json", "number");
  assert.equal(first.stdout, `${HIT}1\n`);
  assert.equal(second.stdout, first.stdout, "the bytes of the first answer");
  assert.equal(second.stderr, "", "a hit prints nothing on stderr (the first call's stderr was gh's own, and is not replayed)");
  assert.match(first.stderr, /stderr-of-call-1/, "POSITIVE CONTROL: the first call did reach the stub");
  assert.equal(sandbox.calls().length, 1, "the stub was called once");
  const resources = sandbox.ledgerLines().map((line) => line.split("\t", 3)[2]);
  assert.deepEqual(resources, ["graphql?", "cache"], "a hit is recorded, as `cache`, which spends no point");
});

test("#4148: a different argument, directory or repository is a different read", async () => {
  const sandbox = host();
  await sandbox.call({}, "pr", "list", "--json", "number");
  await sandbox.call({}, "pr", "list", "--json", "number,title");
  await sandbox.call({ GH_REPO: "a11ign/agent-org" }, "pr", "list", "--json", "number");
  mkdirSync(join(sandbox.root, "sub"));
  await sandbox.call({ CWD: join(sandbox.root, "sub") }, "pr", "list", "--json", "number");
  assert.equal(sandbox.calls().length, 4, "four distinct reads, four calls");
});

test("#4148: what is never cached: -i, -H, rate_limit, graphql, --web, --watch, and a failed read", async () => {
  const never: string[][] = [["api", "-i", "repos/o/r/pulls"], ["api", "-H", "If-None-Match: x", "repos/o/r/pulls"], ["api", "rate_limit"], ["api", "repos/o/r/rate_limit"],
    ["api", "graphql", "-f", "query=query { viewer { login } }"], ["pr", "view", "1", "--web"], ["pr", "checks", "1", "--watch"]];
  await Promise.all(never.map(assertRunsBothTimes));
  const sandbox = host();
  const failing = { STUB_STATUS: "1" };
  await sandbox.call(failing, "issue", "view", "99");
  await sandbox.call({}, "issue", "view", "99");
  assert.equal(sandbox.calls().filter((c) => c === "issue view 99").length, 2, "an exit 1 is not stored");
});

test("#4148: N is 30 or less whatever is asked, and an aged entry is read again", async () => {
  const sandbox = host();
  const environment = { A11Y_GH_READ_CACHE_SECONDS: "999" };
  await sandbox.call(environment, "pr", "view", "1");
  sandbox.age(MAX_TTL - 5);
  const young = await sandbox.call(environment, "pr", "view", "1");
  assert.equal(young.stdout, `${HIT}1\n`, "25 s old: still answered");
  sandbox.age(MAX_TTL + 5);
  const aged = await sandbox.call(environment, "pr", "view", "1");
  assert.equal(aged.stdout, `${HIT}2\n`, "35 s old, with 999 asked: read again, so the bound is 30");
  const off = host();
  await off.call({ A11Y_GH_READ_CACHE: "off" }, "pr", "view", "1");
  await off.call({ A11Y_GH_READ_CACHE: "off" }, "pr", "view", "1");
  assert.equal(off.calls().length, 2, "A11Y_GH_READ_CACHE=off skips it");
  assert.ok(!existsSync(join(off.rc, "e")), "and stores nothing");
});

test("A11-482: a read cache this process cannot write is skipped in silence: the read is answered, and stderr has no `cannot create`", async () => {
  const sandbox = host();
  const cache = join(sandbox.root, "read-only-cache");
  mkdirSync(join(cache, "e"), { recursive: true });
  chmodSync(join(cache, "e"), 0o555);
  await assertReadSkipsUnwritableCache(sandbox, cache);
});

async function assertReadSkipsUnwritableCache(sandbox: Host, cache: string): Promise<void> {
  try {
    await assertReadAnsweredInSilence(sandbox, cache);
  } finally {
    chmodSync(join(cache, "e"), 0o755);
  }
}

async function assertReadAnsweredInSilence(sandbox: Host, cache: string): Promise<void> {
  const read = await sandbox.call({ A11Y_GH_READ_CACHE_DIR: cache }, "pr", "list", "--json", "number");
  assert.equal(read.status, 0, read.stderr);
  assert.equal(read.stdout, `${HIT}1\n`, "the read itself is unchanged");
  assert.equal(read.stderr, "stderr-of-call-1\n", "only gh's own stderr: the failed store prints nothing");
  assert.deepEqual(readdirSync(join(cache, "e")), [], "and nothing was stored");
}

/**
 * A host of its own for `commandArguments`, which therefore run beside the others: two calls, both reaching the stub.
 * @param commandArguments the arguments of the call, run twice on one host
 */
async function assertRunsBothTimes(commandArguments: string[]): Promise<void> {
  const sandbox = host();
  await sandbox.call({}, ...commandArguments);
  await sandbox.call({}, ...commandArguments);
  assert.equal(sandbox.calls().length, 2, `${commandArguments.join(" ")} ran both times`);
}
