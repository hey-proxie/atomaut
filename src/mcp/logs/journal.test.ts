/** HEY-582: `atomaut ticket:journal` searches one host's stored lines through the board's route, and says when finding nothing proves nothing */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, test } from "node:test";

import { COMMANDS } from "../../commands.ts";
import { testEach } from "../../lib/test-each.ts";
import { journalRoute } from "../../ticket-mode/board-routes/journal-route.ts";
import { mcpRoutes } from "../../ticket-mode/board-routes/mcp-routes.ts";
import type { McpRouteDependencies } from "../../ticket-mode/board-routes/mcp-routes.types.ts";
import { gapsOf, journalText, literalPattern, readJournal, readShippingHosts } from "../../ticket-mode/failure-alerts/journal.ts";
import type { JournalRead } from "../../ticket-mode/failure-alerts/journal.types.ts";
import { standInStore } from "../../ticket-mode/failure-alerts/journal-store-fixture.ts";
import type { StandInStore, StoredLine } from "../../ticket-mode/failure-alerts/journal-store-fixture.types.ts";
import { BoardRefusalError } from "../board/board-client.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { ErrorSentence } from "./errors.types.ts";
import type { RefusedQuery } from "./journal.test.types.ts";
import { journalAnswer, journalFailure } from "./journal-command.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = Date.parse("2026-12-29T12:00:00Z");
const SINCE = NOW - DAY;
const stores: StandInStore[] = [];
after(() => { for (const each of stores) each.close(); });

const line = (at: number, text: string, unit = "atomaut-instance.service"): StoredLine => ({ at, host: "agents", unit, text });

/** A day of a line every five minutes from `agents`, none between the minutes `from` and `to` into the day. */
const quietDay = ([from, to]: readonly [number, number] = [-1, -1]): StoredLine[] =>
  Array.from({ length: 288 }, (_each, at) => at * 5).filter((minute) => minute <= from || minute >= to).map((minute) => line(SINCE + minute * MINUTE, `tick ${minute}`));

async function store(lines: StoredLine[]) {
  const made = await standInStore(lines);
  stores.push(made);
  return made;
}

/** The board as the command reaches it: its route over `monitoringLogs`. */
const boardOver = (monitoringLogs: string | undefined): BoardClient => ({
  read: async (path) => {
    const url = new URL(path, "http://board");
    const [status, body] = (await journalRoute({ now: () => NOW, monitoringLogs }, { method: "GET", path: url.pathname, query: url.searchParams })) ?? [0, {}];
    if (status !== 200) throw new BoardRefusalError(status, (body as ErrorSentence).error);
    return body;
  },
  send: async () => assert.fail("a read only"),
});

const DAY_ASK = ["--host=agents", "--match=verdict-json.ts", "--since=24h"];

/** How the command ends for `argv` on a board over `logs`: its stderr and its exit code. */
async function failureOf(argv: readonly string[], logs: string | undefined) {
  const [outcome] = await Promise.allSettled([journalAnswer(argv, boardOver(logs), NOW)]);
  return outcome?.status === "rejected" ? journalFailure(outcome.reason) : assert.fail("answered");
}

test("a covered day with nothing that matches prints 0 matching lines, the host's first and last line, and exits 0", async () => {
  const logs = await store(quietDay());
  const { text, code } = await journalAnswer(DAY_ASK, boardOver(logs.url), NOW);
  assert.match(text, /^0 matching lines of agents for "verdict-json\.ts", 2026-12-28T12:00:00\.000Z to 2026-12-29T12:00:00\.000Z\./);
  assert.match(text, /First line of agents in the window 2026-12-28T12:00:00\.000Z, last 2026-12-29T11:55:00\.000Z\./);
  assert.doesNotMatch(text, /not covered/);
  assert.equal(code, 0);
});

test("lines of every level that hold the text are counted and printed with time and unit, newest first", async () => {
  const held = [3, 1, 2].map((hour) => line(SINCE + hour * 60 * MINUTE + MINUTE, `the board thread was held ${hour} level=info`));
  const logs = await store([...quietDay(), ...held]);
  const { text } = await journalAnswer(["--host=agents", "--match=the board thread was held", "--since=24h"], boardOver(logs.url), NOW);
  assert.match(text, /^3 matching lines /);
  assert.deepEqual(text.split("\n").slice(1, 4), [3, 2, 1].map((hour) => `  ${new Date(SINCE + hour * 60 * MINUTE + MINUTE).toISOString()} atomaut-instance.service: the board thread was held ${hour} level=info`));
  assert.ok(logs.queries.every((query) => !query.get("query")?.includes("level")), "no query holds the search to a level");
});

test("only the newest 20 are shown, each cut at 300 characters, and the count says all", async () => {
  const many = Array.from({ length: 25 }, (_each, at) => line(SINCE + at * MINUTE, `held ${"x".repeat(400)}`));
  const logs = await store([...quietDay(), ...many]);
  const read = await readJournal(logs.url, { host: "agents", match: "held", sinceMs: SINCE, untilMs: NOW });
  assert.deepEqual([read.count, read.lines.length, read.lines[0]?.text.length], [25, 20, 301]);
  assert.match(journalText(read), /\(the newest 20 are shown\)/);
});

test("a gap is named, what matched is still printed, and it exits 3", async () => {
  const logs = await store([...quietDay([120, 160]), line(SINCE + 5 * MINUTE, "verdict-json.ts held")]);
  const { text, code } = await journalAnswer(DAY_ASK, boardOver(logs.url), NOW);
  assert.match(text, /^1 matching line /);
  assert.match(text, /verdict-json\.ts held/);
  assert.match(text, /No line from agents between 2026-12-28T14:00:00\.000Z and 2026-12-28T14:40:00\.000Z: the window is not covered\./);
  assert.equal(code, 3);
});

const at = (minute: number) => minute * MINUTE;
const bucket = (first: number, last: number) => ({ first: at(first), last: at(last) });
const spans = (gaps: ReturnType<typeof gapsOf>) => gaps.map(({ from, to }) => [Date.parse(from) / MINUTE, Date.parse(to) / MINUTE]);

test("a gap is one longer than 10 minutes, the window's two ends included", () => {
  const covered = { sinceMs: 0, untilMs: at(40), buckets: [bucket(10, 12), bucket(22, 30)] };
  assert.deepEqual(gapsOf(covered), [], "10 minutes at the start, between and at the end is covered");
  const [late, early] = [{ ...covered, untilMs: at(41) }, { ...covered, sinceMs: at(-1) }];
  assert.deepEqual(spans(gapsOf(late)), [[30, 41]]);
  assert.deepEqual(spans(gapsOf(early)), [[-1, 10]]);
  const holed = { ...covered, buckets: [bucket(10, 11), bucket(22, 30)] };
  assert.deepEqual(spans(gapsOf(holed)), [[11, 22]]);
});

test("the text is literal: what a pattern would read as anything is looked for as itself", async () => {
  const logs = await store([...quietDay(), line(SINCE + MINUTE, "axb"), line(SINCE + 2 * MINUTE, String.raw`a.b (1) [2] c|d \ "q"`)]);
  const ask = { host: "agents", sinceMs: SINCE, untilMs: NOW };
  const matches = ["a.b", "(1) [2]", String.raw`c|d \ "q"`, ".*"];
  const reads = await Promise.all(matches.map((match) => readJournal(logs.url, { ...ask, match })));
  assert.deepEqual(reads.map(({ count }) => count), [1, 1, 1, 0]);
  assert.equal(literalPattern("a.b*"), String.raw`a\.b\*`);
});

test("a unit narrows the matches, and the host's lines, not the unit's, cover the window", async () => {
  const logs = await store([...quietDay(), line(SINCE + MINUTE, "held", "other.service"), line(SINCE + 2 * MINUTE, "held")]);
  const { text, code } = await journalAnswer(["--host=agents", "--unit=other.service", "--match=held", "--since=24h"], boardOver(logs.url), NOW);
  assert.match(text, /^1 matching line of agents other\.service /);
  assert.equal(code, 0);
});

test("--until ends the window, and --json answers the record with the same exit code", async () => {
  const logs = await store([...quietDay(), line(NOW - MINUTE, "late verdict-json.ts")]);
  const { text, code } = await journalAnswer([...DAY_ASK, "--until=2h", "--json"], boardOver(logs.url), NOW);
  const read = JSON.parse(text) as JournalRead;
  assert.deepEqual([read.count, read.until, code], [0, NOW - 2 * 60 * MINUTE, 0]);
});

testEach("a search that cannot be answered says which way, prints no count and exits 3", [
  { name: "no store", lines: null, argv: DAY_ASK, says: /this board has no log store/ },
  { name: "no line from the host", lines: [{ ...line(SINCE, "x"), host: "other" }], argv: DAY_ASK, says: /the store holds no line from host agents in this window/ },
  { name: "no line from the unit", lines: quietDay(), argv: [...DAY_ASK, "--unit=gone.service"], says: /the store holds no line from unit gone\.service of host agents/ },
], async ({ lines, argv, says }) => {
  const made = await store(lines ?? []);
  const { said, code } = await failureOf(argv, lines === null ? undefined : made.url);
  assert.match(said, says);
  assert.doesNotMatch(said, /matching line|usage/);
  assert.equal(code, 3);
});

test("a store that does not answer is said, and exits 3", async () => {
  const gone = await store([]);
  gone.close();
  const { said, code } = await failureOf(DAY_ASK, gone.url);
  assert.match(said, /the monitoring store could not be read/);
  assert.equal(code, 3);
});

test("a board that cannot be reached exits 3", () => {
  assert.equal(journalFailure(new TypeError("fetch failed")).code, 3);
});

testEach("an argument it does not take exits 1 with the usage, and the store is not read", [
  { name: "no host", argv: ["--match=x", "--since=1h"] },
  { name: "no match", argv: ["--host=agents", "--since=1h"] },
  { name: "no since", argv: ["--host=agents", "--match=x"] },
  { name: "an empty match", argv: ["--host=agents", "--match=", "--since=1h"] },
  { name: "a host that is no name", argv: ["--host=a b", "--match=x", "--since=1h"] },
  { name: "a unit that is no name", argv: ["--host=agents", "--unit=a\"b", "--match=x", "--since=1h"] },
  { name: "more than 30 days back", argv: ["--host=agents", "--match=x", "--since=31d"] },
  { name: "an end before the start", argv: ["--host=agents", "--match=x", "--since=1h", "--until=2h"] },
  { name: "a time that is none", argv: ["--host=agents", "--match=x", "--since=soon"] },
  { name: "an unknown flag", argv: [...DAY_ASK, "--regex"] },
], async ({ argv }) => {
  const logs = await store(quietDay());
  const { said, code } = await failureOf(argv, logs.url);
  assert.match(said, /usage: atomaut ticket:journal/);
  assert.equal(code, 1);
  assert.deepEqual(logs.queries, []);
});

test("the route names only itself, and the shipping hosts are those with a line in the last day", async () => {
  assert.equal(await journalRoute({ now: () => NOW, monitoringLogs: undefined }, { method: "POST", path: "/api/monitoring/journal", query: new URLSearchParams() }), undefined);
  const logs = await store([line(NOW - MINUTE, "x"), { ...line(NOW - 2 * DAY, "x"), host: "old" }]);
  const hosts = await readShippingHosts(logs.url, NOW);
  assert.deepEqual(hosts, ["agents"]);
  assert.equal(logs.queries.at(-1)?.get("query"), "* | stats by (host) count() lines", "every line of a host counts");
});

testEach<RefusedQuery>("the route refuses a query that leaves out what it needs, and searches nothing", [
  { name: "no host", query: { match: "x", since: String(SINCE) }, says: /host must be/ },
  { name: "no match", query: { host: "agents", since: String(SINCE) }, says: /match must be/ },
  { name: "no since", query: { host: "agents", match: "x" }, says: /at most 30 days back/ },
], async ({ query, says }) => {
  const logs = await store(quietDay());
  const request = { method: "GET", path: "/api/monitoring/journal", query: new URLSearchParams(query) };
  const [status, body] = (await journalRoute({ now: () => NOW, monitoringLogs: logs.url }, request)) ?? [0, {}];
  assert.equal(status, 400);
  assert.match((body as ErrorSentence).error, says);
  assert.deepEqual(logs.queries, []);
});

test("HEY-653: a doctor row is left whole, and a line that only quotes one is cut", async () => {
  const row = `ticket:serve: doctor row: file waits 2026-12-28: WARN: ${"x".repeat(400)}; 40 minutes waited level=info`;
  const quoted = `ticket:serve: HEY-1: said doctor row: ${"x".repeat(400)}`;
  const logs = await store([...quietDay(), line(SINCE + 2 * MINUTE, row), line(SINCE + MINUTE, quoted)]);
  const read = await readJournal(logs.url, { host: "agents", match: "doctor row: ", sinceMs: SINCE, untilMs: NOW });
  assert.deepEqual([read.lines[0]?.text, read.lines[1]?.text.length], [row, 301]);
});

test("a line of exactly 300 characters is not cut", async () => {
  const logs = await store([...quietDay(), line(SINCE + MINUTE, "z".repeat(300))]);
  const read = await readJournal(logs.url, { host: "agents", match: "zzz", sinceMs: SINCE, untilMs: NOW });
  assert.equal(read.lines[0]?.text, "z".repeat(300));
});

test("atomaut ticket:journal is the command's name, and its program is there", () => {
  assert.equal(COMMANDS["ticket:journal"], "commands/ticket-mode/journal-cli.ts");
  assert.ok(existsSync(new URL(`../../${COMMANDS["ticket:journal"]}`, import.meta.url)));
});

test("the board's own list of routes answers the search", async () => {
  const logs = await store(quietDay());
  const dependencies = { now: () => NOW, monitoringLogs: logs.url } as unknown as McpRouteDependencies;
  const query = new URLSearchParams({ host: "agents", match: "tick 5", since: String(SINCE) });
  const [status] = (await mcpRoutes(dependencies, { method: "GET", path: "/api/monitoring/journal", body: {}, query })) ?? [0, {}];
  assert.equal(status, 200);
});
