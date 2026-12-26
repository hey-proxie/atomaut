// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here, against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.
/**
 * THE TICK'S SNAPSHOT AND THE CACHE'S VERDICTS in the `gh` read cache.
 * The plain cache keeps an entry 20 s, so the tick test ages its entry 120 s to show the snapshot still serves it.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { host, HIT, storedThenAged, verdictOf, writeGeneration, type Host } from "./gh-read-cache.test.support.ts";

/** the verdict's `:`-separated parts: `<verdict>:<argument digest>:<key digest>:<repository slug>` */
const DIGEST_ARGV = 1;
const DIGEST_KEY = 2;

const stored = async (sandbox: Host) => {
  writeGeneration({ rc: sandbox.rc, slug: "a11ign_agent-org", counter: 1, verifiedSecondsAgo: 5 });
  await sandbox.call({ A11Y_TICK_SNAPSHOT: "1", GH_REPO: "a11ign/agent-org" }, "pr", "list", "--json", "number");
  sandbox.age(120);
};

test("#4148: the TICK's snapshot: an old entry is served to a tick process while the generation holds, and never to a session", async () => {
  const session = host();
  const tick = host();
  await Promise.all([stored(session), stored(tick)]);
  const sessionRead = await session.call({ GH_REPO: "a11ign/agent-org" }, "pr", "list", "--json", "number");
  assert.equal(sessionRead.stdout, `${HIT}2\n`, "a SESSION (no A11Y_TICK_SNAPSHOT) is read afresh");
  const tickRead = await tick.call({ A11Y_TICK_SNAPSHOT: "1", GH_REPO: "a11ign/agent-org" }, "pr", "list", "--json", "number");
  assert.equal(tickRead.stdout, `${HIT}1\n`, "the tick's own process is served the 120 s old entry");
  assert.equal(tick.calls().length, 1);
});

test("#4148: the generation decides: unchanged is served, moved is read again, and a stale verification is not believed", async () => {
  const sandbox = host();
  const tick = { A11Y_TICK_SNAPSHOT: "1", GH_REPO: "a11ign/agent-org" };
  await storedThenAged(sandbox, tick, 1);
  const stillStored = await sandbox.call(tick, "pr", "list");
  assert.equal(stillStored.stdout, `${HIT}1\n`, "generation 1 still, verified 5 s ago: the entry from 200 s ago is served");
  assert.equal(sandbox.calls().length, 1);
  sandbox.age(200);
  writeGeneration({ rc: sandbox.rc, slug: "a11ign_agent-org", counter: 2, verifiedSecondsAgo: 5 });
  const changed = await sandbox.call(tick, "pr", "list");
  assert.equal(changed.stdout, `${HIT}2\n`, "the repository CHANGED (generation 2): read again");
  sandbox.age(200);
  writeGeneration({ rc: sandbox.rc, slug: "a11ign_agent-org", counter: 2, verifiedSecondsAgo: 400 });
  const unverified = await sandbox.call(tick, "pr", "list");
  assert.equal(unverified.stdout, `${HIT}3\n`, "generation 2 but last verified 400 s ago: a tick that stopped refreshing is not believed");
  const other = host();
  await other.call({ ...tick, GH_REPO: "a11ign/lab" }, "pr", "list");
  other.age(200);
  const otherRead = await other.call({ ...tick, GH_REPO: "a11ign/lab" }, "pr", "list");
  assert.equal(otherRead.stdout, `${HIT}2\n`, "no generation file for the repository: no snapshot, only the 20 s");
});

test("agent-org#742: the ledger's last field is the cache verdict: miss-absent, hit-ttl, then miss-generation-moved, and `-` for a call the cache never looked at", async () => {
  const sandbox = host();
  const tick = { A11Y_TICK_SNAPSHOT: "1", GH_REPO: "a11ign/agent-org" };
  await sandbox.call({}, "pr", "list", "--json", "number");
  await sandbox.call({}, "pr", "list", "--json", "number");
  await sandbox.call({}, "pr", "merge", "7");
  const [first, second, write] = verdictOf(sandbox);
  assert.match(first, /^miss-absent:[0-9a-f]{8}:[0-9a-f]{8}:default$/, "POSITIVE CONTROL: a read the cache looked at carries a verdict");
  assert.match(second, /^hit-ttl:/, "the identical read inside N seconds is a hit, and says which kind");
  assert.equal(second.split(":", 2)[DIGEST_ARGV], first.split(":", 2)[DIGEST_ARGV], "the same question has the same argument digest");
  assert.equal(write, "-", "a write is not a read the cache looked at");
  const movedSandbox = host();
  await storedThenAged(movedSandbox, tick, 2);
  await movedSandbox.call(tick, "pr", "list");
  assert.match(verdictOf(movedSandbox)[1], /^miss-generation-moved:[0-9a-f]{8}:[0-9a-f]{8}:a11ign_agent-org$/, "the repository changed since the entry was stored: that is the reason, named");
  const agedSandbox = host();
  await agedSandbox.call({ GH_REPO: "a11ign/agent-org" }, "pr", "list");
  agedSandbox.age(200);
  await agedSandbox.call({ GH_REPO: "a11ign/agent-org" }, "pr", "list");
  assert.match(verdictOf(agedSandbox)[1], /^miss-no-snapshot:/, "a session past N seconds is not a tick child: no snapshot, and the verdict says so rather than 'absent'");
});

test("agent-org#742: the same arguments from another directory keep their argument digest and change the key digest, which is how a key that moves between ticks is read", async () => {
  const sandbox = host();
  const other = join(sandbox.root, "elsewhere");
  mkdirSync(other);
  await sandbox.call({}, "issue", "list", "--state", "open");
  await sandbox.call({ CWD: other }, "issue", "list", "--state", "open");
  await sandbox.call({}, "issue", "list", "--state", "closed");
  const [openHere, openElsewhere, closedHere] = verdictOf(sandbox).map((v) => v.split(":"));
  assert.equal(openElsewhere[DIGEST_ARGV], openHere[DIGEST_ARGV], "one question");
  assert.notEqual(closedHere[DIGEST_ARGV], openHere[DIGEST_ARGV], "two questions have two digests: a digest that is always the same would pass the line above and name nothing");
  assert.notEqual(openElsewhere[DIGEST_KEY], openHere[DIGEST_KEY], "two entries");
  assert.match(openElsewhere[0], /^miss-absent$/, "and the second was not served by the first's entry");
});
