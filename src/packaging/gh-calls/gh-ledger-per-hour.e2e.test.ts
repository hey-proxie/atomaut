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
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseLedger } from "../../gh-ledger/parse-ledger.ts";
import { parseRollup, perHour, renderPerHour, rollupPathOf } from "../../gh-ledger/hourly-callers.ts";
import { settle } from "../../gh-ledger/settle-points.ts";
import { topSpender } from "../../gh-ledger/top-spender.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { main } from "../../gh-ledger-program.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { line, WORKERS } from "./gh-ledger-per-hour.test.support.ts";
import type { CountedLineFields } from "./gh-ledger-per-hour.e2e.types.ts";

const COST = 3;

/**
 * A response names its cost only when its query asked for `rateLimit { cost }`; `gh pr list` and `gh issue view` build their own queries without it.
 * The counter in the response head is the pool's own.
 */
const COSTED_BODY = `{"data":{},"rateLimit":{"remaining":4990,"cost":${COST},"resetAt":"2026-10-08T15:00:00Z"}}`;

/** The wrapper's text with its placeholders filled; every path it uses is overridden by an environment variable below. */
const WRAPPER = (() => {
  const text = readFileSync(fileURLToPath(new URL("../../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
  const rendered = join(temporaryDirectoryForFile("gh-per-hour-render-"), "gh");
  writeFileSync(rendered, text.replaceAll(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

const host = () => {
  const root = temporaryDirectory("gh-per-hour-4148-");
  const config = join(root, "cfg");
  mkdirSync(config);
  writeFileSync(join(config, "hosts.yml"), `github.com:\n    user: ${WORKERS}\n    oauth_token: not-a-token\n`);
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh",
    String.raw`[ "$3" = -i ] && [ -n "$STUB_USED" ] && printf 'HTTP/2.0 200 OK\r\nX-Ratelimit-Resource: graphql\r\nX-Ratelimit-Used: %s\r\nX-Ratelimit-Reset: 1791925000\r\n\r\n' "$STUB_USED"`,
    `[ "$1 $2" = "api graphql" ] && printf '%s' "$STUB_BODY"`, "exit 0", ""].join("\n"), { mode: 0o755 });
  const ledger = join(config, "gh-calls.tsv");
  const extra: Record<string, string> = {};
  const call = (now: string, ...commandArguments: string[]) => spawnSync("sh", [WRAPPER, ...commandArguments], { encoding: "utf8", input: "",
    env: { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: config, A11Y_GH_LEDGER_NOW: now, A11Y_GH_LEDGER_MAX_BYTES: "1500", A11Y_GH_READ_CACHE: "off", STUB_BODY: COSTED_BODY, ...extra } });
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

const CALLER = "/usr/bin/node /x/src/work-gate.ts";

/**
 * The lines the wrapper writes for `count` calls of an hour, a costed `api graphql` call and a `pr list` call in turn.
 * @param hour the UTC hour, as `YYYY-MM-DDTHH`
 * @param count how many lines
 */
const pairLines = (hour: string, count: number) => Array.from({ length: count }, (_, i) =>
  line(`${hour}:${String(i).padStart(2, "0")}:00Z`, i % 2 === 0 ? { command: "api graphql", cost: String(COST) } : { resource: "graphql?" }));

/**
 * Appends `lines` to the ledger, as earlier calls would have.
 * @param sandbox the host whose ledger is filled
 * @param lines the ledger lines
 */
function fill(sandbox: ReturnType<typeof host>, lines: string[]) {
  appendFileSync(sandbox.ledger, `${lines.join("\n")}\n`);
}

/**
 * What a ledger line says, without the time and the process that wrote it.
 * @param ledgerLine one line of the ledger
 */
const saidBy = (ledgerLine: string) => ledgerLine.split("\t").slice(1, 5);

test("#4148: a rollup written as the trim drops lines keeps every hour: the ledger plus the rollup count every call made", () => {
  const sandbox = host();
  sandbox.extra.LEDGER_CALLER = CALLER;
  const hours = ["2026-10-08T13", "2026-10-08T14", "2026-10-08T15"];
  fill(sandbox, [...pairLines(hours[0], 12), ...pairLines(hours[1], 12).slice(1)]);
  assert.equal(sandbox.call(`${hours[1]}:30:00Z`, "api", "graphql", "-f", "query=query{viewer{login}}").status, 0);
  const costed = readFileSync(sandbox.ledger, "utf8").trimEnd().split("\n").at(-1) ?? "";
  assert.deepEqual(saidBy(costed), saidBy(pairLines(hours[1], 1)[0]), "the line written here by hand is the one the wrapper writes");
  fill(sandbox, pairLines(hours[2], 12).slice(0, 11));
  assert.equal(sandbox.call(`${hours[2]}:30:00Z`, "pr", "list").status, 0);
  const written = 36;
  const kept = parseLedger(readFileSync(sandbox.ledger, "utf8"));
  assert.ok(kept.length < written, `POSITIVE CONTROL: the trim must have dropped lines (${kept.length} kept of ${written}), or this proves nothing`);
  assert.ok(existsSync(rollupPathOf(sandbox.ledger)), "the trim wrote a rollup beside the ledger");
  const rollup = parseRollup(readFileSync(rollupPathOf(sandbox.ledger), "utf8"));
  const rows = perHour(kept, rollup, { account: WORKERS });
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
  const counted = ({ time, used, reset, cost }: CountedLineFields) =>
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
  const shared = settle(parseLedger(dropped)).filter((entry) => entry.settled === "shared").length;
  assert.ok(shared > 0, "POSITIVE CONTROL: some counter-less lines sit between two readings of one window in the dropped half");
  const rollup = parseRollup(readFileSync(rollupPathOf(sandbox.ledger), "utf8"));
  const actual = perHour([], rollup, { account: WORKERS, resource: "graphql" });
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

test("#4148: the CLI prints the per-hour reading from a ledger and its rollup", async () => {
  const directory = temporaryDirectoryForFile("gh-per-hour-cli-");
  const ledger = join(directory, "gh-calls.tsv");
  writeFileSync(ledger, `${line("2026-10-08T14:00:00Z")}\n`);
  writeFileSync(rollupPathOf(ledger), `2026-10-08T13\t${WORKERS}\tgraphql\t2026\t0\t2026\n`);
  const commandArguments = [ledger, "--per-hour", "--account", WORKERS, "--resource", "graphql"];
  const result = await inProcess(asProgram(new URL("../../gh-ledger.ts", import.meta.url), commandArguments, main));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^2026-10-08T13Z +2026 calls +0 points read +2026 floor points$/m, "the 13:00Z baseline is reproduced from the rollup");
  assert.match(result.stdout, /^2026-10-08T14Z +1 calls/m);
});

test("agent-org#1395: through the wrapper, an hour the responses never costed is accounted for by the pool's counter, within 10%", () => {
  const sandbox = host();
  const bare = '{"data":{"viewer":{"login":"x"}}}';
  sandbox.extra.STUB_BODY = bare;
  const written = (minute: number, used: number) =>
    [`2026-10-13T20:0${minute}:00Z`, WORKERS, "graphql", "", "0", "api graphql", "-", CALLER, "-", "-", String(used), "1791925000"].join("\t");
  sandbox.extra.STUB_USED = "1";
  assert.equal(sandbox.call("2026-10-13T20:00:00Z", "api", "graphql").status, 0);
  fill(sandbox, [written(1, 8)]);
  delete sandbox.extra.STUB_USED;
  assert.equal(sandbox.call("2026-10-13T20:02:00Z", "pr", "list").status, 0);
  fill(sandbox, [written(3, 15), written(4, 16)]);
  const text = readFileSync(sandbox.ledger, "utf8");
  const entries = parseLedger(text);
  assert.equal(entries.length, 5, "POSITIVE CONTROL: every call wrote a line");
  assert.deepEqual(readFileSync(sandbox.ledger, "utf8").split("\n", 1)[0].split("\t").slice(1, 6), written(0, 1).split("\t").slice(1, 6), "the lines written here by hand are the ones the wrapper writes");
  assert.deepEqual(entries.map((entry) => entry.used), [1, 8, undefined, 15, 16], "the wrapper wrote the counter the head carried, and none where it asked for none");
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

const at = (s: number) => `2026-10-13T20:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}Z`;
const prList = (time: string) => line(time, { resource: "graphql?", command: "pr list" });

test("#1482: the trim's rollup settles the reviewer's ordering too: a `pr list` between two readings of A is shared out when B's baseline comes between them", () => {
  const sandbox = host();
  const R1 = 1791925000;
  const R2 = 1791928600;
  const pool: Record<number, number> = { [R1]: 104, [R2]: 500 };
  const counted = (time: string, used: number, reset: number) =>
    [time, WORKERS, "graphql", "", "0", "api graphql", "-", "/usr/bin/node /x/src/work-gate.ts", "-", "-", String(used), String(reset)].join("\t");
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
  const rollup = parseRollup(readFileSync(rollupPathOf(sandbox.ledger), "utf8"));
  const actual = perHour([], rollup, { account: WORKERS, resource: "graphql" });
  const expected = perHour(parseLedger(dropped), [], { account: WORKERS, resource: "graphql" });
  assert.deepEqual(actual, expected, "the rollup is what `settle` makes of the same lines, hour by hour, read and floor alike");
});
