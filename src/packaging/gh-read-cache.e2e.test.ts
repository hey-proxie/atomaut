// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here, against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.
/**
 * The wrapper is started once per question, by a driver shell per step (`shell-batch.test.support.ts`): this process starts the driver, not each run.
 * The plain cache keeps an entry 20 s, so the tick test ages its entry 120 s to show the snapshot still serves it.
 * A read that names no repository could be another's (gh takes it from the directory's remote), so a write to a named repository drops it too.
 * A call that names no repository may have changed any repository, so a write like that drops every read.
 * A method that is not GET, or a body flag with no method (gh sends a POST), is still a write.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir, tmpDirForFile } from "../lib/tmp-fixture.ts";
import { runInOrder, runLanes, type Call, type Ran } from "./shell-batch.test.support.ts";

const WORKERS = "a11ign-ai-workers";
const NOW = "2026-10-08T15:00:00Z";
const MAX_TTL = 30;
const HIT = "stdout-of-call-";

const WRAPPER = (() => {
  const text = readFileSync(fileURLToPath(new URL("../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
  const rendered = join(tmpDirForFile("gh-read-cache-render-"), "gh");
  writeFileSync(rendered, text.replace(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

/** A stub `gh-real` that numbers its calls, so the SECOND answer of an uncached read differs from the first and a cache hit is the first one repeated. */
const host = () => {
  const root = tmpDir("gh-read-cache-4148-");
  const cfg = join(root, "cfg");
  mkdirSync(cfg);
  writeFileSync(join(cfg, "hosts.yml"), `github.com:\n    user: ${WORKERS}\n    oauth_token: not-a-token\n`);
  const log = join(root, "calls.log");
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh",
    `echo "$*" >> "${log}"`,
    `n=$(wc -l < "${log}" | tr -d ' ')`,
    `printf '${HIT}%s\\n' "$n"`,
    `echo "stderr-of-call-$n" >&2`,
    `exit \${STUB_STATUS:-0}`, ""].join("\n"), { mode: 0o755 });
  const ledger = join(cfg, "gh-calls.tsv");
  const rc = join(cfg, "read-cache");
  const step = (extra: Record<string, string>, ...args: string[]): Call => ({ argv: ["sh", WRAPPER, ...args], cwd: extra.CWD ?? root,
    env: { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: cfg, A11Y_GH_LEDGER_NOW: NOW, ...extra } });
  const call = (extra: Record<string, string>, ...args: string[]) => runInOrder([step(extra, ...args)])[0]!;
  const logSoFar = (): Call => ({ argv: ["sh", "-c", `[ ! -f "${log}" ] || cat "${log}"`], cwd: root, env: { PATH: process.env.PATH ?? "" } });
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
  const ledgerLines = () => (existsSync(ledger) ? readFileSync(ledger, "utf8").split("\n").filter(Boolean) : []);
  const age = (seconds: number) => {
    for (const name of readdirSync(join(rc, "e"))) {
      const path = join(rc, "e", name);
      ageEntry({ path, seconds });
    }
  };
  return { root, cfg, rc, step, logSoFar, call, calls, ledgerLines, age };
};

/** The calls the stub had taken when its log read `log`. */
const lineCount = (log: Ran): number => log.stdout.split("\n").filter(Boolean).length;

function ageEntry({ path, seconds }: { path: string; seconds: number }): void {
  const [first, ...rest] = readFileSync(path, "utf8").split("\n");
  const [, gen] = first.split(" ");
  writeFileSync(path, [`${Math.floor(Date.now() / 1000) - seconds} ${gen}`, ...rest].join("\n"));
}

test("#4148: an identical read inside N seconds is answered from disk: same bytes, no second call, nothing on stderr, a `cache` line in the ledger", () => {
  const sandbox = host();
  const read = sandbox.step({}, "pr", "list", "--json", "number");
  const [first, second] = runInOrder([read, read]) as [Ran, Ran];
  assert.equal(first.stdout, `${HIT}1\n`);
  assert.equal(second.stdout, first.stdout, "the bytes of the first answer");
  assert.equal(second.stderr, "", "a hit prints nothing on stderr (the first call's stderr was gh's own, and is not replayed)");
  assert.match(first.stderr, /stderr-of-call-1/, "POSITIVE CONTROL: the first call did reach the stub");
  assert.equal(sandbox.calls().length, 1, "the stub was called once");
  const resources = sandbox.ledgerLines().map((line) => line.split("\t")[2]);
  assert.deepEqual(resources, ["graphql?", "cache"], "a hit is recorded, as `cache`, which spends no point");
});

test("#4148: a different argument, directory or repository is a different read", () => {
  const sandbox = host();
  mkdirSync(join(sandbox.root, "sub"));
  runInOrder([
    sandbox.step({}, "pr", "list", "--json", "number"),
    sandbox.step({}, "pr", "list", "--json", "number,title"),
    sandbox.step({ GH_REPO: "a11ign/agent-org" }, "pr", "list", "--json", "number"),
    sandbox.step({ CWD: join(sandbox.root, "sub") }, "pr", "list", "--json", "number"),
  ]);
  assert.equal(sandbox.calls().length, 4, "four distinct reads, four calls");
});

test("#4148: ANY write by this account drops the cache: the read after it goes to GitHub", () => {
  const sandbox = host();
  const view = sandbox.step({}, "issue", "view", "7");
  const [, cached, , after] = runInOrder([view, view, sandbox.step({}, "issue", "edit", "7", "--add-label", "x"), view]) as [Ran, Ran, Ran, Ran];
  assert.equal(cached.stdout, `${HIT}1\n`, "POSITIVE CONTROL: it was cached");
  assert.equal(after.stdout, `${HIT}3\n`, "the read after the write is a new call");
  assertWritesDropCache(sandbox, [["pr", "merge", "1"], ["api", "-X", "PATCH", "repos/o/r/issues/1"], ["api", "repos/o/r/issues", "-f", "title=x"], ["auth", "login"], ["some-unknown-verb"]]);
  const mutation = sandbox.step({}, "api", "graphql", "-f", "query=mutation { addLabel }");
  const other = sandbox.step({}, "issue", "view", "8");
  const ran = runInOrder([mutation, other, mutation, other]);
  assert.equal(ran.at(-1)!.stdout.startsWith(HIT), true);
  assert.equal(sandbox.calls().filter((c) => c === "issue view 8").length, 2, "a graphql MUTATION is a write too");
});

test("#4148: what is never cached: -i, -H, rate_limit, graphql, --web, --watch, and a failed read", () => {
  const sandbox = host();
  const never: string[][] = [["api", "-i", "repos/o/r/pulls"], ["api", "-H", "If-None-Match: x", "repos/o/r/pulls"], ["api", "rate_limit"], ["api", "repos/o/r/rate_limit"],
    ["api", "graphql", "-f", "query=query { viewer { login } }"], ["pr", "view", "1", "--web"], ["pr", "checks", "1", "--watch"]];
  assertRunBothTimes(sandbox, never);
  runInOrder([sandbox.step({ STUB_STATUS: "1" }, "issue", "view", "99"), sandbox.step({}, "issue", "view", "99")]);
  assert.equal(sandbox.calls().filter((c) => c === "issue view 99").length, 2, "an exit 1 is not stored");
});

test("#4148: N is 30 or less whatever is asked, and an aged entry is read again", () => {
  const sandbox = host();
  const env = { A11Y_GH_READ_CACHE_SECONDS: "999" };
  sandbox.call(env, "pr", "view", "1");
  sandbox.age(MAX_TTL - 5);
  assert.equal(sandbox.call(env, "pr", "view", "1").stdout, `${HIT}1\n`, "25 s old: still answered");
  sandbox.age(MAX_TTL + 5);
  assert.equal(sandbox.call(env, "pr", "view", "1").stdout, `${HIT}2\n`, "35 s old, with 999 asked: read again, so the bound is 30");
  const off = host();
  const skipped = off.step({ A11Y_GH_READ_CACHE: "off" }, "pr", "view", "1");
  runInOrder([skipped, skipped]);
  assert.equal(off.calls().length, 2, "A11Y_GH_READ_CACHE=off skips it");
  assert.ok(!existsSync(join(off.rc, "e")), "and stores nothing");
});

const writeGeneration = ({ rc, slug, counter, verifiedSecondsAgo }: { rc: string; slug: string; counter: number; verifiedSecondsAgo: number }) => {
  mkdirSync(join(rc, "gen"), { recursive: true });
  writeFileSync(join(rc, "gen", slug), `${counter} ${Math.floor(Date.now() / 1000) - verifiedSecondsAgo}\n`);
};

/**
 * A tick call stores its entry under generation 1; 200 s later the repository sits at generation `next`.
 *
 * @param sandbox the host the calls run on
 * @param tick the environment that makes the call a tick child
 * @param next the generation the repository moves to
 */
const storedThenAged = (sandbox: ReturnType<typeof host>, tick: Record<string, string>, next: number) => {
  writeGeneration({ rc: sandbox.rc, slug: "a11ign_agent-org", counter: 1, verifiedSecondsAgo: 5 });
  sandbox.call(tick, "pr", "list");
  sandbox.age(200);
  writeGeneration({ rc: sandbox.rc, slug: "a11ign_agent-org", counter: next, verifiedSecondsAgo: 5 });
};

test("#4148: the TICK's snapshot: an old entry is served to a tick process while the generation holds, and never to a session", () => {
  const stored = (sandbox: ReturnType<typeof host>) => {
    writeGeneration({ rc: sandbox.rc, slug: "a11ign_agent-org", counter: 1, verifiedSecondsAgo: 5 });
    sandbox.call({ A11Y_TICK_SNAPSHOT: "1", GH_REPO: "a11ign/agent-org" }, "pr", "list", "--json", "number");
    sandbox.age(120);
  };
  const session = host();
  stored(session);
  assert.equal(session.call({ GH_REPO: "a11ign/agent-org" }, "pr", "list", "--json", "number").stdout, `${HIT}2\n`, "a SESSION (no A11Y_TICK_SNAPSHOT) is read afresh");
  const tick = host();
  stored(tick);
  assert.equal(tick.call({ A11Y_TICK_SNAPSHOT: "1", GH_REPO: "a11ign/agent-org" }, "pr", "list", "--json", "number").stdout, `${HIT}1\n`, "the tick's own process is served the 120 s old entry");
  assert.equal(tick.calls().length, 1);
});

test("#4148: the generation decides: unchanged is served, moved is read again, and a stale verification is not believed", () => {
  const sandbox = host();
  const tick = { A11Y_TICK_SNAPSHOT: "1", GH_REPO: "a11ign/agent-org" };
  storedThenAged(sandbox, tick, 1);
  assert.equal(sandbox.call(tick, "pr", "list").stdout, `${HIT}1\n`, "generation 1 still, verified 5 s ago: the entry from 200 s ago is served");
  assert.equal(sandbox.calls().length, 1);
  sandbox.age(200);
  writeGeneration({ rc: sandbox.rc, slug: "a11ign_agent-org", counter: 2, verifiedSecondsAgo: 5 });
  assert.equal(sandbox.call(tick, "pr", "list").stdout, `${HIT}2\n`, "the repository CHANGED (generation 2): read again");
  sandbox.age(200);
  writeGeneration({ rc: sandbox.rc, slug: "a11ign_agent-org", counter: 2, verifiedSecondsAgo: 400 });
  assert.equal(sandbox.call(tick, "pr", "list").stdout, `${HIT}3\n`, "generation 2 but last verified 400 s ago: a tick that stopped refreshing is not believed");
  const other = host();
  other.call({ ...tick, GH_REPO: "a11ign/lab" }, "pr", "list");
  other.age(200);
  assert.equal(other.call({ ...tick, GH_REPO: "a11ign/lab" }, "pr", "list").stdout, `${HIT}2\n`, "no generation file for the repository: no snapshot, only the 20 s");
});

type Host = ReturnType<typeof host>;
const readOf = (h: Host, repo: string) => h.step({}, "issue", "view", "7", "-R", repo);
const countOf = (h: Host, repo: string) => h.calls().filter((c) => c === `issue view 7 -R ${repo}`).length;

/** Each of `writes` between two reads of the host `sandbox`, in order, with the stub's log read after the first read and after the second. */
function assertWritesDropCache(sandbox: Host, writes: string[][]): void {
  const view = sandbox.step({}, "issue", "view", "7");
  const ran = runInOrder(writes.flatMap((write) => [view, sandbox.logSoFar(), sandbox.step({}, ...write), view, sandbox.logSoFar()]));
  writes.forEach((write, index) => {
    const [, before, , , after] = ran.slice(index * 5, index * 5 + 5) as [Ran, Ran, Ran, Ran, Ran];
    assert.equal(lineCount(after), lineCount(before) + 2, `${write.join(" ")}: the write and the re-read both ran`);
  });
}

/** Each of `never` twice on the host `sandbox`, with the stub's log read around each pair. */
function assertRunBothTimes(sandbox: Host, never: string[][]): void {
  const pairs = never.flatMap((args) => [sandbox.step({}, ...args), sandbox.step({}, ...args), sandbox.logSoFar()]);
  const ran = runInOrder([sandbox.logSoFar(), ...pairs]);
  never.forEach((args, i) => assert.equal(lineCount(ran[i * 3 + 3]!), lineCount(ran[i * 3]!) + 2, `${args.join(" ")} ran both times`));
}

function assertCallsKeepCache(table: { name: string; args: string[] }[]): void {
  const done = onFreshHosts(table, ({ args }, h) => [readOf(h, "o/x"), h.step({}, ...args), readOf(h, "o/x")]);
  for (const { given: { name }, sandbox, ran } of done) {
    assert.equal(ran[2]!.stdout, `${HIT}1\n`, `${name}: the second identical read is a cache hit`);
    assert.equal(countOf(sandbox, "o/x"), 1, `${name}: the read reached the stub once`);
  }
}

/** One host of its own for each case of `table`, which `steps` turns into calls, the cases side by side in one driver. */
function onFreshHosts<T>(table: T[], steps: (given: T, sandbox: Host) => Call[]): { given: T; sandbox: Host; ran: Ran[] }[] {
  const planned = table.map((given) => ({ given, sandbox: host() }));
  const ran = runLanes(planned.map(({ given, sandbox }) => steps(given, sandbox)));
  return planned.map((plan, i) => ({ ...plan, ran: ran[i]! }));
}

function assertWritesDropRead(table: string[][]): void {
  const done = onFreshHosts(table, (args, h) => [readOf(h, "o/x"), h.step({}, ...args), readOf(h, "o/x")]);
  for (const { given: args, sandbox } of done) assert.equal(countOf(sandbox, "o/x"), 2, `${args.join(" ")}: a write, and the read after it went to GitHub`);
}

type Write = { name: string; env: Record<string, string>; args: string[] };

function assertWritesDropOnlyTheirRepository(table: Write[]): void {
  const done = onFreshHosts(table, ({ env, args }, h) =>
    [readOf(h, "o/x"), readOf(h, "o/y"), h.step(env, ...args), readOf(h, "o/y"), h.logSoFar(), readOf(h, "o/x")]);
  done.forEach(assertOnlyRepositoryDropped);
}

function assertOnlyRepositoryDropped({ given: { name }, sandbox, ran }: { given: Write; sandbox: Host; ran: Ran[] }): void {
  assert.equal(ran[3]!.stdout.startsWith(HIT), true);
  assert.equal(ran[4]!.stdout.split("\n").filter((c) => c === "issue view 7 -R o/y").length, 1, `${name}: repository Y's cached read is still a hit`);
  assert.equal(countOf(sandbox, "o/x"), 2, `${name}: repository X's read was dropped and went to GitHub`);
}

function assertUnnamedWritesDropBoth(table: string[][]): void {
  const done = onFreshHosts(table, (args, h) => [readOf(h, "o/x"), readOf(h, "o/y"), h.step({}, ...args), readOf(h, "o/x"), readOf(h, "o/y")]);
  for (const { given: args, sandbox } of done) {
    assert.equal(countOf(sandbox, "o/x") + countOf(sandbox, "o/y"), 4, `${args.join(" ")}: names no repository, so both X and Y were read again`);
  }
}

test("#4148 part 6: a call that writes nothing to GitHub does not drop the cache: git-credential, and `api` with a named GET method", () => {
  const notWrites: Array<{ name: string; args: string[] }> = [
    { name: "auth git-credential get (the helper behind every git fetch and push)", args: ["auth", "git-credential", "get"] },
    { name: "api --method GET -f k=v", args: ["api", "--method", "GET", "-f", "k=v", "repos/o/x/issues"] },
    { name: "api -X GET", args: ["api", "-X", "GET", "repos/o/x/issues"] },
    { name: "api -XGET and a lower-case method", args: ["api", "-XGET", "--method=get", "repos/o/x/issues"] },
    { name: "api --method GET -F k=v", args: ["api", "repos/o/x/issues", "--method", "GET", "-F", "per_page=5"] },
  ];
  assertCallsKeepCache(notWrites);
  const stillWrites = [["api", "-X", "PATCH", "repos/o/x/issues/1"], ["api", "--method", "POST", "-f", "k=v", "repos/o/x/issues"], ["api", "repos/o/x/issues", "-f", "k=v"],
    ["api", "-X", "GET", "--input", "-", "repos/o/x/issues"], ["auth", "login"]];
  assertWritesDropRead(stillWrites);
});

test("#4148 part 6: a write to repository X drops X's reads and leaves Y's; a write that names no repository drops both", () => {
  const writes: Array<{ name: string; env: Record<string, string>; args: string[] }> = [
    { name: "issue edit -R o/x", env: {}, args: ["issue", "edit", "7", "-R", "o/x", "--add-label", "l"] },
    { name: "issue edit with GH_REPO=o/x", env: { GH_REPO: "o/x" }, args: ["issue", "edit", "7", "--add-label", "l"] },
    { name: "api -X PATCH repos/o/x/...", env: {}, args: ["api", "-X", "PATCH", "repos/o/x/issues/1", "-f", "state=closed"] },
    { name: "api -X PATCH /repos/O/X/... (a leading slash, and GitHub's names are case-insensitive)", env: {}, args: ["api", "-X", "PATCH", "/repos/O/X/issues/1"] },
    { name: "a graphql mutation with GH_REPO=o/x", env: { GH_REPO: "o/x" }, args: ["api", "graphql", "-f", "query=mutation { addLabelsToLabelable }"] },
  ];
  assertWritesDropOnlyTheirRepository(writes);
  const unknown = host();
  const view = unknown.step({}, "issue", "view", "7");
  runInOrder([view, unknown.step({}, "issue", "edit", "7", "-R", "o/x", "--add-label", "l"), view]);
  assert.equal(unknown.calls().filter((c) => c === "issue view 7").length, 2, "a read naming no repository is dropped by a write to a named one");
  assertUnnamedWritesDropBoth([["issue", "edit", "7", "--add-label", "l"], ["api", "-X", "PATCH", "user"], ["api", "graphql", "-f", "query=mutation { x }"], ["some-unknown-verb"]]);
});

/**
 * The ledger's tenth field names why a read missed: the ledger holds the subcommand and never the arguments, so a repeated question and a different one each tick could not be told apart.
 *
 * @param h the host whose ledger is read
 */
const verdictOf = (h: ReturnType<typeof host>) => h.ledgerLines().map((line) => line.split("\t")[9]);
/** the verdict's `:`-separated parts: `<verdict>:<argument digest>:<key digest>:<repository slug>` */
const DIGEST_ARGV = 1;
const DIGEST_KEY = 2;

test("agent-org#742: the ledger's last field is the cache verdict: miss-absent, hit-ttl, then miss-generation-moved, and `-` for a call the cache never looked at", () => {
  const sandbox = host();
  const tick = { A11Y_TICK_SNAPSHOT: "1", GH_REPO: "a11ign/agent-org" };
  const list = sandbox.step({}, "pr", "list", "--json", "number");
  runInOrder([list, list, sandbox.step({}, "pr", "merge", "7")]);
  const [first, second, write] = verdictOf(sandbox);
  assert.match(first, /^miss-absent:[0-9a-f]{8}:[0-9a-f]{8}:default$/, "POSITIVE CONTROL: a read the cache looked at carries a verdict");
  assert.match(second, /^hit-ttl:/, "the identical read inside N seconds is a hit, and says which kind");
  assert.equal(second.split(":")[DIGEST_ARGV], first.split(":")[DIGEST_ARGV], "the same question has the same argument digest");
  assert.equal(write, "-", "a write is not a read the cache looked at");
  const movedSandbox = host();
  storedThenAged(movedSandbox, tick, 2);
  movedSandbox.call(tick, "pr", "list");
  assert.match(verdictOf(movedSandbox)[1], /^miss-generation-moved:[0-9a-f]{8}:[0-9a-f]{8}:a11ign_agent-org$/, "the repository changed since the entry was stored: that is the reason, named");
  const agedSandbox = host();
  agedSandbox.call({ GH_REPO: "a11ign/agent-org" }, "pr", "list");
  agedSandbox.age(200);
  agedSandbox.call({ GH_REPO: "a11ign/agent-org" }, "pr", "list");
  assert.match(verdictOf(agedSandbox)[1], /^miss-no-snapshot:/, "a session past N seconds is not a tick child: no snapshot, and the verdict says so rather than 'absent'");
});

test("agent-org#742: the same arguments from another directory keep their argument digest and change the key digest, which is how a key that moves between ticks is read", () => {
  const sandbox = host();
  const other = join(sandbox.root, "elsewhere");
  mkdirSync(other);
  runInOrder([
    sandbox.step({}, "issue", "list", "--state", "open"),
    sandbox.step({ CWD: other }, "issue", "list", "--state", "open"),
    sandbox.step({}, "issue", "list", "--state", "closed"),
  ]);
  const [openHere, openElsewhere, closedHere] = verdictOf(sandbox).map((v) => v.split(":"));
  assert.equal(openElsewhere[DIGEST_ARGV], openHere[DIGEST_ARGV], "one question");
  assert.notEqual(closedHere[DIGEST_ARGV], openHere[DIGEST_ARGV], "two questions have two digests: a digest that is always the same would pass the line above and name nothing");
  assert.notEqual(openElsewhere[DIGEST_KEY], openHere[DIGEST_KEY], "two entries");
  assert.match(openElsewhere[0], /^miss-absent$/, "and the second was not served by the first's entry");
});

test("A11-482: a read cache this process cannot write is skipped in silence: the read is answered, and stderr has no `cannot create`", () => {
  const sandbox = host();
  const cache = join(sandbox.root, "read-only-cache");
  mkdirSync(join(cache, "e"), { recursive: true });
  chmodSync(join(cache, "e"), 0o555);
  assertReadSkipsUnwritableCache(sandbox, cache);
});

function assertReadSkipsUnwritableCache(sandbox: ReturnType<typeof host>, cache: string): void {
  try {
    assertReadAnsweredInSilence(sandbox, cache);
  } finally {
    chmodSync(join(cache, "e"), 0o755);
  }
}

function assertReadAnsweredInSilence(sandbox: ReturnType<typeof host>, cache: string): void {
  const read = sandbox.call({ A11Y_GH_READ_CACHE_DIR: cache }, "pr", "list", "--json", "number");
  assert.equal(read.status, 0, read.stderr);
  assert.equal(read.stdout, `${HIT}1\n`, "the read itself is unchanged");
  assert.equal(read.stderr, "stderr-of-call-1\n", "only gh's own stderr: the failed store prints nothing");
  assert.deepEqual(readdirSync(join(cache, "e")), [], "and nothing was stored");
}
