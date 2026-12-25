// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here, against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.
/**
 * Import `hold-and-rerun-readings.ts` only after `ATOMAUT_HOST` points at the host file, since `org-health.ts` resolves its checkout at import; with no host file the suite would refuse.
 * The tree walk in the holders test is a walk, not `git grep`, so a file nobody has added yet is checked too.
 * `app-token-cache.ts` is left out of that test because it reads the token's expiry, never the token.
 * The `MOVED` total in the trim test takes the first dropped line as the window's baseline, so the movement is the counter's rise from it to the last dropped line.
 * A counter that goes back inside one reset window is two calls answered out of order and moves nothing.
 * A rollup row of six fields, written before the counter was kept, is read with no movement claimed.
 * A line whose resource is `graphql?` is counted in the graphql pool, as an inference, since its response named no pool.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseLedger } from "../gh-ledger/parse-ledger.ts";
import { parseRollup, perHour, renderPerHour, rollupPathOf } from "../gh-ledger/hourly-callers.ts";
import { settle } from "../gh-ledger/settle-points.ts";
import { spenderPhrase, topSpender } from "../gh-ledger/top-spender.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../lib/tmp-fixture.ts";

const SCRATCH = temporaryDirectoryForFile("gh-per-hour-project-");
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("./fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
const { poolLowReading } = await import("../org-health/hold-and-rerun-readings.ts");

const WORKERS = "a11ign-ai-workers";
const LEADS = "a11ign-ai-leads";
const COST = 3;
/**
 * A response names its cost only when its query asked for `rateLimit { cost }`; `gh pr list` and `gh issue view` build their own queries without it.
 * The counter in the response head is the pool's own.
 */
const COSTED_BODY = `{"data":{},"rateLimit":{"remaining":4990,"cost":${COST},"resetAt":"2026-10-08T15:00:00Z"}}`;

/**
 * One ledger line as `plugins/github/wrapper/gh` writes it (nine fields); `cost` is the field a costed response fills.
 * @param time the UTC time the call was made, as the ledger writes it
 * @param opts the line's fields, all optional
 * @param opts.account the account the call was made under
 * @param opts.resource the pool the call spent from
 * @param opts.cost the points the response reported, empty when it reported none
 * @param opts.command the gh command the line records
 * @param opts.caller the process that made the call
 */
const line = (time: string, { account = WORKERS, resource = "graphql", cost = "", command = "pr list", caller = "/usr/bin/node /x/src/work-gate.ts" } = {}) =>
  [time, account, resource, cost, "0", command, "-", caller, "-"].join("\t");

test("#4148: --per-hour buckets one account's one resource by UTC hour, with the points READ apart from the floor", () => {
  const entries = parseLedger([
    line("2026-10-08T13:00:00Z"), line("2026-10-08T13:59:59Z"), line("2026-10-08T13:30:00Z", { cost: "5" }),
    line("2026-10-08T14:00:00Z", { resource: "graphql?" }),
    line("2026-10-08T13:10:00Z", { resource: "core" }), line("2026-10-08T13:11:00Z", { account: LEADS }),
  ].join("\n"));
  const hours = perHour(entries, [], { account: WORKERS, resource: "graphql" });
  assert.deepEqual(hours, [
    { hour: "2026-10-08T13", calls: 3, read: 5, floor: 7 },
    { hour: "2026-10-08T14", calls: 1, read: 0, floor: 1 },
  ]);
  assert.equal(renderPerHour(hours).split("\n").filter(Boolean).length, 2, "one line per hour");
  assert.match(renderPerHour(hours), /^2026-10-08T13Z +3 calls +5 points read +7 floor points$/m);
  assert.match(renderPerHour([]), /no calls recorded/, "an account with nothing says so rather than printing an empty reading");
});

test("#4148: the rollup is ADDED to the ledger's lines, so an hour present in both is one reading and not two", () => {
  const rollup = parseRollup("2026-10-08T13\t" + WORKERS + "\tgraphql\t10\t4\t12\nnot a rollup line\n2026-10-08T13\t" + WORKERS + "\tgraphql\tx\t1\t1\n");
  assert.equal(rollup.length, 1, "a malformed row is skipped, as a half ledger line is");
  const hours = perHour(parseLedger(line("2026-10-08T13:50:00Z")), rollup, { account: WORKERS, resource: "graphql" });
  assert.deepEqual(hours, [{ hour: "2026-10-08T13", calls: 11, read: 4, floor: 13 }]);
});

/** The wrapper's text with its placeholders filled; every path it uses is overridden by an environment variable below. */
const WRAPPER = (() => {
  const text = readFileSync(fileURLToPath(new URL("../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
  const rendered = join(temporaryDirectoryForFile("gh-per-hour-render-"), "gh");
  writeFileSync(rendered, text.replace(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

const host = () => {
  const root = temporaryDirectory("gh-per-hour-4148-");
  const cfg = join(root, "cfg");
  mkdirSync(cfg);
  writeFileSync(join(cfg, "hosts.yml"), `github.com:\n    user: ${WORKERS}\n    oauth_token: not-a-token\n`);
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh",
    `[ "$3" = -i ] && [ -n "$STUB_USED" ] && printf 'HTTP/2.0 200 OK\\r\\nX-Ratelimit-Resource: graphql\\r\\nX-Ratelimit-Used: %s\\r\\nX-Ratelimit-Reset: 1791925000\\r\\n\\r\\n' "$STUB_USED"`,
    `[ "$1 $2" = "api graphql" ] && printf '%s' "$STUB_BODY"`, "exit 0", ""].join("\n"), { mode: 0o755 });
  const ledger = join(cfg, "gh-calls.tsv");
  const extra: Record<string, string> = {};
  const call = (now: string, ...args: string[]) => spawnSync("sh", [WRAPPER, ...args], { encoding: "utf8", input: "",
    env: { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: cfg, A11Y_GH_LEDGER_NOW: now, A11Y_GH_LEDGER_MAX_BYTES: "1500", A11Y_GH_READ_CACHE: "off", STUB_BODY: COSTED_BODY, ...extra } });
  return { ledger, call, extra };
};

/**
 * Writes `fixture` past the bound, makes one more call so the trim drops the older half, and returns what the trim kept and dropped.
 * @param sandbox the stub-backed ledger path and call helper from `host()`
 * @param fixture the ledger lines to write before the call
 */
function trimmed(sandbox: ReturnType<typeof host>, fixture: string[]) {
  const fixtureText = `${fixture.join("\n")}\n`;
  writeFileSync(sandbox.ledger, fixtureText);
  const { status } = sandbox.call("2026-10-13T21:00:00Z", "pr", "list");
  const kept = readFileSync(sandbox.ledger, "utf8");
  const appended = kept.slice(kept.lastIndexOf("\n", kept.length - 2) + 1);
  const keptFixture = kept.slice(0, kept.length - appended.length);
  const dropped = fixtureText.slice(0, fixtureText.length - keptFixture.length);
  return { status, fixtureText, keptFixture, dropped };
}

/**
 * One `api graphql` call and one `pr list` call, each answered with status 0.
 * @param sandbox the host the calls go through
 * @param hour the UTC hour the calls are made in, as `YYYY-MM-DDTHH`
 * @param minute the minute within the hour, 0 to 5
 */
function assertCallPairSucceeds(sandbox: ReturnType<typeof host>, hour: string, minute: number) {
  const result = sandbox.call(`${hour}:0${minute}:00Z`, "api", "graphql", "-f", "query=query{viewer{login}}");
  assert.equal(result.status, 0);
  const r2 = sandbox.call(`${hour}:1${minute}:00Z`, "pr", "list");
  assert.equal(r2.status, 0);
}

test("#4148: a rollup written as the trim drops lines keeps every hour: the ledger plus the rollup count every call made", () => {
  const sandbox = host();
  const hours = ["2026-10-08T13", "2026-10-08T14", "2026-10-08T15"];
  let written = 0;
  for (const hour of hours) {
    for (let minute = 0; minute < 6; minute += 1) {
      assertCallPairSucceeds(sandbox, hour, minute);
      written += 2;
    }
  }
  const kept = parseLedger(readFileSync(sandbox.ledger, "utf8"));
  assert.ok(kept.length < written, `POSITIVE CONTROL: the trim must have dropped lines (${kept.length} kept of ${written}), or this proves nothing`);
  assert.ok(existsSync(rollupPathOf(sandbox.ledger)), "the trim wrote a rollup beside the ledger");
  const rows = perHour(kept, parseRollup(readFileSync(rollupPathOf(sandbox.ledger), "utf8")), { account: WORKERS });
  const total = rows.reduce((sum, r) => sum + r.calls, 0);
  assert.equal(total, written, "every call is in exactly one of the two files");
  for (const hour of hours) {
    const row = rows.find((r) => r.hour === hour);
    assert.deepEqual(row && { calls: row.calls, read: row.read, floor: row.floor }, { calls: 12, read: 6 * COST, floor: 6 * COST + 6 }, `${hour}: the reading survived the trim`);
  }
  const lines = readFileSync(rollupPathOf(sandbox.ledger), "utf8").split("\n").filter(Boolean);
  assert.equal(new Set(lines.map((ledgerLine) => ledgerLine.split("\t").slice(0, 3).join("\t"))).size, lines.length, "merged on every trim: one row per hour, account and resource, never one per trim");
});

test("#1482: the rollup a trim writes holds what `settle` makes of the dropped lines: counter-less lines are shared out, not left at the floor", () => {
  const sandbox = host();
  const R1 = 1791925000;
  const R2 = 1791928600;
  const pool: Record<number, number> = { [R1]: 100, [R2]: 500 };
  const counted = ({ time, used, reset, cost }: { time: string; used: number; reset: number; cost: string }) =>
    [time, WORKERS, "graphql", cost, "0", "api graphql", "-", "/usr/bin/node /x/src/work-gate.ts", "-", "-", String(used), String(reset)].join("\t");
  const fixture: string[] = [];
  const appendPrList = (time: string) => {
    pool[R1] += 1;
    fixture.push(line(time, { resource: "graphql?", command: "pr list" }));
  };
  const appendCounted = (time: string, reset: number, cost: string) => {
    pool[reset] += 2;
    fixture.push(counted({ time, used: pool[reset], reset, cost }));
  };
  for (let minute = 0; minute < 40; minute += 1) {
    const time = `2026-10-13T20:${String(minute).padStart(2, "0")}:00Z`;
    if (minute % 3 === 2) appendPrList(time);
    else appendCounted(time, minute % 4 === 0 ? R2 : R1, minute % 7 === 0 ? String(COST) : "");
  }
  const { status, fixtureText, keptFixture, dropped } = trimmed(sandbox, fixture);
  assert.equal(status, 0);
  assert.ok(fixtureText.endsWith(keptFixture), "POSITIVE CONTROL: what the trim kept is the newest lines of the fixture, whole");
  assert.ok(dropped.split("\n").filter(Boolean).length >= 20, "POSITIVE CONTROL: the trim dropped the older lines");
  const shared = settle(parseLedger(dropped)).filter((e) => e.settled === "shared").length;
  assert.ok(shared > 0, "POSITIVE CONTROL: some counter-less lines sit between two readings of one window in the dropped half");
  const actual = perHour([], parseRollup(readFileSync(rollupPathOf(sandbox.ledger), "utf8")), { account: WORKERS, resource: "graphql" });
  const expected = perHour(parseLedger(dropped), [], { account: WORKERS, resource: "graphql" });
  assert.deepEqual(actual, expected, "the rollup is what `settle` makes of the same lines, hour by hour, read and floor alike");
});

test("agent-org#1420: the rollup a trim writes keeps the hour's counter movement, so a trimmed hour is not read as its floor", () => {
  const sandbox = host();
  const RESET = 1791925000;
  const fixtureText = `${Array.from({ length: 40 }, (_, i) => [`2026-10-13T20:${String(i).padStart(2, "0")}:00Z`, WORKERS, "graphql", "1", "0", "api graphql", "-",
    "/usr/bin/node /x/src/work-gate.ts", "-", "-", String(100 + i * 10), String(RESET)].join("\t")).join("\n")}\n`;
  writeFileSync(sandbox.ledger, fixtureText);
  assert.equal(sandbox.call("2026-10-13T21:00:00Z", "pr", "list").status, 0);
  const kept = readFileSync(sandbox.ledger, "utf8");
  const keptFixture = kept.slice(0, kept.length - kept.slice(kept.lastIndexOf("\n", kept.length - 2) + 1).length);
  const dropped = fixtureText.slice(0, fixtureText.length - keptFixture.length);
  const droppedLines = dropped.split("\n").filter(Boolean);
  assert.ok(droppedLines.length >= 20 && fixtureText.endsWith(keptFixture), "POSITIVE CONTROL: the trim dropped the older lines and kept the newest, whole");
  const rows = parseRollup(readFileSync(rollupPathOf(sandbox.ledger), "utf8"));
  const MOVED = (droppedLines.length - 1) * 10;
  assert.equal(rows.reduce((sum, r) => sum + (r.moved ?? 0), 0), MOVED, "the rollup carries the counter's movement over the dropped hour");
  const [hour] = perHour([], rows, { account: WORKERS, resource: "graphql" });
  assert.deepEqual({ calls: hour.calls, floor: hour.floor, moved: hour.moved }, { calls: droppedLines.length, floor: droppedLines.length, moved: MOVED }, "and reads back as the movement, not its one-point-per-call floor");
  assert.deepEqual(perHour([], rows, { account: WORKERS, resource: "graphql" }), perHour(parseLedger(dropped), [], { account: WORKERS, resource: "graphql" }), "the rollup and the lines it replaced read the same");
  assert.match(renderPerHour([hour]), new RegExp(`${MOVED} moved by the pool's counter`));
  assert.deepEqual(parseRollup("2026-10-13T20\t" + WORKERS + "\tgraphql\t3\t3\t3\n"), [{ hour: "2026-10-13T20", account: WORKERS, resource: "graphql", calls: 3, read: 3, floor: 3 }]);
});

test("#4148: the CLI prints the per-hour reading from a ledger and its rollup", () => {
  const dir = temporaryDirectoryForFile("gh-per-hour-cli-");
  const ledger = join(dir, "gh-calls.tsv");
  writeFileSync(ledger, `${line("2026-10-08T14:00:00Z")}\n`);
  writeFileSync(rollupPathOf(ledger), `2026-10-08T13\t${WORKERS}\tgraphql\t2026\t0\t2026\n`);
  const cli = fileURLToPath(new URL("../gh-ledger.ts", import.meta.url));
  const result = spawnSync(process.execPath, [cli, ledger, "--per-hour", "--account", WORKERS, "--resource", "graphql"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^2026-10-08T13Z +2026 calls +0 points read +2026 floor points$/m, "the 13:00Z baseline is reproduced from the rollup");
  assert.match(result.stdout, /^2026-10-08T14Z +1 calls/m);
});

const NOW = Date.parse("2026-10-08T15:30:00Z");

test("#4148: topSpender names the script with the most points in the last hour, and says nothing for an hour with none", () => {
  const entries = parseLedger([
    ...Array.from({ length: 5 }, (_, i) => line(`2026-10-08T15:0${i}:00Z`, { caller: "/usr/bin/node -e /* work-gate.ts runBatch */ const { execFile }" })),
    line("2026-10-08T15:10:00Z", { command: "issue list", caller: "/usr/bin/node /x/src/work-tick.ts" }),
    line("2026-10-08T13:00:00Z", { caller: "/usr/bin/node /x/src/old.mjs" }),
    line("2026-10-08T15:11:00Z", { resource: "core" }),
  ].join("\n"));
  const top = topSpender(entries, { account: WORKERS, now: NOW });
  assert.equal(top?.caller, "work-gate.ts", "a `node -e` batch worker is named for its script, not left as /usr/bin/node");
  assert.deepEqual([top?.points, top?.total], [5, 6]);
  assert.equal(topSpender(entries, { account: WORKERS, now: Date.parse("2026-10-09T15:30:00Z") }), null);
});

test("#4148: api-pool-low names its spender, and says UNREADABLE rather than nothing when the ledger cannot be read", () => {
  const pools = [{ account: WORKERS, resource: "graphql", remaining: 100, limit: 5000, resetAt: "2026-10-08T16:00:00Z" }];
  const named = poolLowReading({ pools, spenderOf: (account) => spenderPhrase("/ledger", account, { now: NOW, read: () => [
    line("2026-10-08T15:01:00Z"), line("2026-10-08T15:02:00Z"), line("2026-10-08T15:03:00Z", { command: "issue list", caller: "/usr/bin/node /x/src/work-tick.ts" })].join("\n") }) });
  assert.equal(named.status, "tripped");
  assert.match(named.detail, /Spender: a11ign-ai-workers's last hour \(3 floor points\): top caller work-gate\.ts \[pr list\], 2 points \(67%\)/);
  assert.match(named.detail, /20% of their limit/, "the 20%-per-account, real-header reading stays as built");
  const unread = poolLowReading({ pools, spenderOf: () => null });
  assert.match(unread.detail, /Spender: .*UNREADABLE/);
  const unchanged = poolLowReading({ pools: [{ ...pools[0], remaining: 1000 }], spenderOf: () => "x" });
  assert.equal(unchanged.status, "clear", "a pool at 20% is not raised, so no spender is looked up");
  const core = poolLowReading({ pools: [{ ...pools[0], resource: "core" }], spenderOf: () => "should not appear" });
  assert.doesNotMatch(core.detail, /Spender/, "the ledger's points are GraphQL's: a core pool is not blamed on them");
  assert.equal(named.discriminator, poolLowReading({ pools, spenderOf: () => null }).discriminator, "the spender is in the detail only: one spent window is still one signal");
});

test("agent-org#1395: through the wrapper, an hour the responses never costed is accounted for by the pool's counter, within 10%", () => {
  const sandbox = host();
  const bare = '{"data":{"viewer":{"login":"x"}}}';
  sandbox.extra.STUB_BODY = bare;
  const script: [string | null, string[]][] = [
    ["1", ["api", "graphql"]],
    ["8", ["api", "graphql"]],
    [null, ["pr", "list"]],
    ["15", ["api", "graphql"]],
    ["16", ["api", "graphql"]],
  ];
  script.forEach(([used, args], minute) => {
    if (used === null) delete sandbox.extra.STUB_USED; else sandbox.extra.STUB_USED = used;
    assert.equal(sandbox.call(`2026-10-13T20:0${minute}:00Z`, ...args).status, 0);
  });
  const text = readFileSync(sandbox.ledger, "utf8");
  const entries = parseLedger(text);
  assert.equal(entries.length, 5, "POSITIVE CONTROL: every call wrote a line");
  assert.deepEqual(entries.map((e) => e.used), [1, 8, undefined, 15, 16], "the wrapper wrote the counter the head carried, and none where it asked for none");
  const POOL_USED = 16;
  const now = Date.parse("2026-10-13T20:10:00Z");
  const settled = topSpender(entries, { account: WORKERS, now });
  assert.ok(settled !== null && Math.abs(settled.total - POOL_USED) <= POOL_USED * 0.1,
    `the ledger accounts for ${settled?.total} of the pool's ${POOL_USED}, within 10%`);
  assert.equal(settled?.total, POOL_USED, "and here, with every movement placed on a call, exactly");
  assert.deepEqual(settled?.counted, { read: 8, shared: 7, floor: 1, unplaced: 0 }, "7 + 1 read off the counter; 7 shared between the `pr list` and the call that closed the gap; the baseline stays a floor point");
  const floor = topSpender(parseLedger(text.split("\n").filter(Boolean).map((ledgerLine) => ledgerLine.split("\t").slice(0, 10).join("\t")).join("\n")), { account: WORKERS, now });
  assert.equal(floor?.total, 5, "CONTROL: without the counter the ledger says 5 of the pool's 16, which is the defect");
  const [hour] = perHour(entries, [], { account: WORKERS, resource: "graphql" });
  assert.deepEqual({ calls: hour.calls, read: hour.read, floor: hour.floor }, { calls: 5, read: 8, floor: 16 }, "--per-hour reads the same: 8 read, and 16 in all with the 7 shared and the baseline");
});

test("agent-org#1395: what the counter moved that no call in the ledger accounts for is `unplaced`, and a window the counter was never read in stays a floor", () => {
  const COUNTED = (time: string, used: number, cost = "") => [time, "app:scheduler", "graphql", cost, "0", "api graphql", "-", "/usr/bin/node /x/src/work-gate.ts", "-", "-", String(used), "1791925000"].join("\t");
  const entries = parseLedger([COUNTED("2026-10-13T20:00:00Z", 100), COUNTED("2026-10-13T20:01:00Z", 110, "3")].join("\n"));
  const top = topSpender(entries, { account: "app:scheduler", now: Date.parse("2026-10-13T20:05:00Z") });
  assert.equal(top?.counted?.unplaced, 7, "a caller of the token that is not in the ledger shows as a movement with no call to go to");
  assert.equal(top?.total, 1 + 3, "and is NOT given to a call that did not spend it");
  const before = topSpender(parseLedger([line("2026-10-13T20:00:00Z", { account: "app:scheduler" })].join("\n")), { account: "app:scheduler", now: Date.parse("2026-10-13T20:05:00Z") });
  assert.equal(before?.counted, undefined, "no reading, no claim: the floor is called a floor");
  const reordered = parseLedger([COUNTED("2026-10-13T20:00:00Z", 100), COUNTED("2026-10-13T20:01:00Z", 105), COUNTED("2026-10-13T20:02:00Z", 103)].join("\n"));
  assert.equal(topSpender(reordered, { account: "app:scheduler", now: Date.parse("2026-10-13T20:05:00Z") })?.total, 1 + 5 + 0);
});

test("agent-org#1395: the scheduler App's token is handed out by `plugins/github/wrapper/gh` alone, so every call that spends its pool is a ledger line", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const sources = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === "fixtures" ? [] : sources(rel);
    return /\.(ts|mjs|js|sh)$/.test(entry.name) && !entry.name.endsWith(".test.ts") ? [rel] : [];
  });
  const MINTS = /mintInstallationToken|tokenPath\(|parseTokenFile|appToken\(/;
  const MINTER = "plugins/github/app-token.ts";
  const files = [...sources("src"), ...sources("scripts"), ...sources("plugins"), "plugins/github/wrapper/gh"];
  const holders = files.filter((f) => MINTS.test(readFileSync(join(root, f), "utf8")) && f !== MINTER && f !== "plugins/github/wrapper/gh" && f !== "src/gh/app-token-cache.ts");
  assert.deepEqual(holders, [], "nothing but the plugin's app-token.ts and wrapper (and wake's expiry reader) reads or mints an installation token");
  assert.ok(MINTS.test(readFileSync(join(root, MINTER), "utf8")), "POSITIVE CONTROL: the pattern finds the minter, so an empty answer above is not a pattern that matches nothing");
});

test("#1482: the trim's rollup settles the reviewer's ordering too: a `pr list` between two readings of A is shared out when B's baseline comes between them", () => {
  const sandbox = host();
  const R1 = 1791925000;
  const R2 = 1791928600;
  const pool: Record<number, number> = { [R1]: 104, [R2]: 500 };
  const at = (s: number) => `2026-10-13T20:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}Z`;
  const counted = (time: string, used: number, reset: number) =>
    [time, WORKERS, "graphql", "", "0", "api graphql", "-", "/usr/bin/node /x/src/work-gate.ts", "-", "-", String(used), String(reset)].join("\t");
  const prList = (time: string) => line(time, { resource: "graphql?", command: "pr list" });
  const fixture: string[] = [counted(at(0), 100, R1), prList(at(30)), counted(at(45), 500, R2), counted(at(60), 104, R1)];
  const appendPrList = (time: string) => {
    pool[R1] += 1;
    fixture.push(prList(time));
  };
  const appendCounted = (time: string, reset: number) => {
    pool[reset] += 2;
    fixture.push(counted(time, pool[reset], reset));
  };
  for (let step = 1; step <= 25; step += 1) {
    const time = at(60 + 5 * step);
    if (step % 3 === 0) appendPrList(time);
    else appendCounted(time, step % 4 === 0 ? R2 : R1);
  }
  const { status, fixtureText, keptFixture, dropped } = trimmed(sandbox, fixture);
  assert.equal(status, 0);
  assert.ok(fixtureText.endsWith(keptFixture), "POSITIVE CONTROL: what the trim kept is the newest lines of the fixture, whole");
  assert.ok(dropped.startsWith(fixture[0]), "POSITIVE CONTROL: the reviewer's ordering is at the head of the dropped half");
  assert.ok(dropped.includes(fixture[3]), "POSITIVE CONTROL: A's second reading is in the dropped half");
  const actual = perHour([], parseRollup(readFileSync(rollupPathOf(sandbox.ledger), "utf8")), { account: WORKERS, resource: "graphql" });
  const expected = perHour(parseLedger(dropped), [], { account: WORKERS, resource: "graphql" });
  assert.deepEqual(actual, expected, "the rollup is what `settle` makes of the same lines, hour by hour, read and floor alike");
});
