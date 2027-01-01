/** HEY-440: `GET /api/retro` and `GET /api/retro/news`: the reading of the code host, its cache and its deadline, and what `check_in` is told. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { MergedPull, MergedPullsWindow } from "../../plugins/contracts/code-host-merged-pulls.types.ts";
import { appendSendBack } from "../paperwork/send-backs.ts";
import { dayCachePath } from "./day-cache.ts";
import type { Tally } from "./figures.types.ts";
import { isNews, newsPath, shownNews } from "./news.ts";
import type { NewsItem } from "./news.types.ts";
import type { Answered, RefusedCase } from "./route.test.types.ts";
import { retroRoute } from "./route.ts";
import type { RetroRouteDependencies } from "./route.types.ts";
import { readOwnSources } from "./sources.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-27T12:00:00Z");
const APP = "a11ign/app";
const GROUP = "a".repeat(40);
const SINCE = Date.parse("2026-12-25T00:00:00Z");

const pull = (mergedAt: string, more: Partial<MergedPull> = {}): MergedPull =>
  ({ url: `https://github.com/${APP}/pull/1`, repository: APP, number: 1, openedAt: mergedAt, mergedAt, firstReviewAt: null, approvedAt: null, removals: [], ...more });

const REMOVED = pull("2026-12-25T11:00:00.000Z", { removals: [{ at: "2026-12-25T09:00:00Z", reason: "failed_checks", by: null, groupCommit: GROUP }] });

/** The pull requests of the day that begins at `since`: `REMOVED` on the 25th. */
const removedOn25th = ({ since }: MergedPullsWindow) => (since.startsWith("2026-12-25") ? [REMOVED] : []);

const dependenciesOf = (codeHost: CodeHost, more: Partial<RetroRouteDependencies> = {}): RetroRouteDependencies =>
  ({ codeHost, repositories: async () => [APP], now: () => NOW, stateDir: temporaryDirectory("retro-route-"), ...more });

const ask = async (dependencies: RetroRouteDependencies, query: Record<string, string> = {}, path = "/api/retro") =>
  (await retroRoute(dependencies, { method: "GET", path, query: new URLSearchParams(query) })) as [number, Answered];

const PERIOD = { since: String(SINCE), until: String(SINCE + 2 * DAY) };

test("HEY-440: the answer reads each day from the period before to now, with the removals of merged and open pull requests and the test that failed", async () => {
  const { codeHost, asked } = hostOf();
  const [status, answer] = await ask(dependenciesOf(codeHost), PERIOD);
  assert.equal(status, 200);
  assert.deepEqual(asked.map(({ since }) => since.slice(8, 10)).toSorted((one, two) => one.localeCompare(two)), ["23", "24", "25", "26", "27"]);
  assert.deepEqual(answer.tallies.map(({ section, name }) => [section, name]), [["queue", "failed_checks"], ["queue", "manual"]]);
});

test("HEY-440: a day that ended more than 24 hours ago is read once, and a later one again", async () => {
  const { codeHost, asked } = hostOf();
  const dependencies = dependenciesOf(codeHost);
  await ask(dependencies, PERIOD);
  asked.length = 0;
  await ask(dependencies, PERIOD);
  assert.deepEqual(asked.map(({ since }) => since.slice(8, 10)).toSorted((one, two) => one.localeCompare(two)), ["26", "27"]);
});

const never = (): Promise<never> => new Promise(() => {});

/** A state folder holding each day of `PERIOD` and the one before for `APP`, as an earlier release kept them. */
function allDaysKept(): string {
  const stateDirectory = temporaryDirectory("retro-route-");
  mkdirSync(dirname(dayCachePath(stateDirectory)), { recursive: true });
  const days = Object.fromEntries(["23", "24", "25", "26", "27"].map((day) => [`2026-12-${day}`, { [APP]: [] }]));
  writeFileSync(dayCachePath(stateDirectory), JSON.stringify({ days }));
  return stateDirectory;
}

/** A state folder holding the 25th as an earlier release kept it. */
function keptByEarlierRelease(): string {
  const stateDirectory = temporaryDirectory("retro-route-");
  mkdirSync(dirname(dayCachePath(stateDirectory)), { recursive: true });
  writeFileSync(dayCachePath(stateDirectory), JSON.stringify({ days: { "2026-12-25": { [APP]: [REMOVED] } } }));
  return stateDirectory;
}

const daysAsked = (asked: readonly MergedPullsWindow[]): string[] => asked.map(({ since }) => since.slice(8, 10)).toSorted((one, two) => one.localeCompare(two));

test("HEY-636: a day an earlier release kept is read again once", async () => {
  const dependencies = dependenciesOf(hostOf().codeHost, { stateDir: keptByEarlierRelease() });
  const first = hostOf();
  await ask({ ...dependencies, codeHost: first.codeHost }, PERIOD);
  assert.deepEqual(daysAsked(first.asked), ["23", "24", "25", "26", "27"]);
  const second = hostOf();
  await ask({ ...dependencies, codeHost: second.codeHost }, PERIOD);
  assert.deepEqual(daysAsked(second.asked), ["26", "27"]);
});

test("HEY-636: a kept day that cannot be read again stands, and is asked again the next time", async () => {
  const stateDirectory = keptByEarlierRelease();
  const refused = hostOf({ readMergedPulls: async (repositories) => repositories.map((repository) => ({ repository, pulls: null })) });
  const [, answer] = await ask(dependenciesOf(refused.codeHost, { stateDir: stateDirectory }), PERIOD);
  assert.ok(answer.notes.some((note) => note.startsWith(`${APP}: 4 days of merged pull requests not read`)), answer.notes.join("\n"));
  const later = hostOf();
  await ask(dependenciesOf(later.codeHost, { stateDir: stateDirectory }), PERIOD);
  assert.ok(daysAsked(later.asked).includes("25"));
});

test("HEY-636: a kept day that is slow to read again leaves time for the rest of the reading", async () => {
  let clock = NOW;
  const wait = async (ms: number): Promise<void> => {
    if (ms > 5000) return never();
    clock = Math.max(clock, NOW + ms);
  };
  const slow = hostOf({ readMergedPulls: never });
  const [, answer] = await ask(dependenciesOf(slow.codeHost, { stateDir: allDaysKept(), now: () => clock, wait }), PERIOD);
  assert.ok(!answer.notes.includes("removals of pull requests still open: not read"), answer.notes.join("\n"));
});

test("HEY-636: a stale repository read beside one not held has the stale deadline, not the reading's", async () => {
  let clock = NOW;
  const wait = async (ms: number): Promise<void> => {
    if (ms > 5000) return never();
    clock = Math.max(clock, NOW + ms);
  };
  const other = hostOf();
  const { codeHost } = hostOf({
    readMergedPulls: async (repositories, window) => (repositories.includes(APP) ? never() : other.codeHost.readMergedPulls?.(repositories, window) ?? never()),
  });
  const stateDirectory = allDaysKept();
  const dependencies = dependenciesOf(codeHost, { repositories: async () => [APP, "a11ign/other"], stateDir: stateDirectory, now: () => clock, wait });
  const [, answer] = await ask(dependencies, PERIOD);
  assert.ok(!answer.notes.includes("removals of pull requests still open: not read"), answer.notes.join("\n"));
  assert.match(readFileSync(dayCachePath(stateDirectory), "utf8"), /"a11ign\/other"/);
});

test("HEY-440: a test in two removals has its own line", async () => {
  const two = pull("2026-12-25T11:00:00Z", { removals: [1, 2].map((hour) => ({ at: `2026-12-25T0${hour}:00:00Z`, reason: "failed_checks", by: null, groupCommit: GROUP })) });
  const { codeHost } = hostOf({ readMergedPulls: async (repositories) => repositories.map((repository) => ({ repository, pulls: [two] })) });
  const [, answer] = await ask(dependenciesOf(codeHost), PERIOD);
  assert.deepEqual(answer.tallies.filter(({ section }) => section === "test").map(({ name, count }) => [name, count]), [["adds two", 2]]);
});

test("HEY-440: a code host that never answers is named as not read, and the answer still ends at the deadline", async () => {
  let clock = NOW;
  const waits: number[] = [];
  const wait = async (ms: number): Promise<void> => { waits.push(ms); clock += ms; };
  const { codeHost } = hostOf({ readMergedPulls: never, readApprovedUnqueued: never });
  const [status, answer] = await ask(dependenciesOf(codeHost, { now: () => clock, wait }), PERIOD);
  assert.equal(status, 200);
  assert.ok(clock - NOW <= 15_000, `took ${clock - NOW} ms of the test's clock`);
  assert.ok(answer.notes.some((note) => note.startsWith(`${APP}: 5 days of merged pull requests not read`)), answer.notes.join("\n"));
  assert.ok(answer.notes.includes("removals of pull requests still open: not read"));
  assert.ok(waits.length > 0);
});

test("HEY-440: a repository the host cannot read is not read, never counted as none", async () => {
  const { codeHost } = hostOf({ readMergedPulls: async (repositories) => repositories.map((repository) => ({ repository, pulls: null })) });
  const [, answer] = await ask(dependenciesOf(codeHost), PERIOD);
  assert.ok(answer.notes.some((note) => note.includes("its pull request and queue figures are not read")));
});

test("HEY-440: a repository with a day of the period unread has no figures from the days that were read", async () => {
  const { codeHost } = hostOf({ async readMergedPulls(repositories, window) {
    return repositories.map((repository) => ({ repository, pulls: window.since.startsWith("2026-12-26") ? null : removedOn25th(window) }));
  } });
  const [, answer] = await ask(dependenciesOf(codeHost), PERIOD);
  assert.deepEqual(answer.time, []);
});

test("HEY-440: nothing is asked of the code host once its time is used up", async () => {
  let clock = NOW;
  const { codeHost, asked } = hostOf();
  await ask(dependenciesOf(codeHost, { now: () => clock, repositories: async () => { clock += 20_000; return [APP]; } }), PERIOD);
  assert.equal(asked.length, 0);
});

test("HEY-440: the news is worked out at most once an hour", async () => {
  let clock = NOW;
  const { codeHost, asked } = hostOf();
  const dependencies = dependenciesOf(codeHost, { now: () => clock });
  const newsAt = async (now: number): Promise<number> => {
    clock = now;
    await ask(dependencies, {}, "/api/retro/news");
    await new Promise((done) => { setImmediate(done); });
    return asked.length;
  };
  const first = await newsAt(NOW);
  assert.ok(first > 0);
  assert.equal(await newsAt(NOW + 59 * 60_000), first);
  assert.ok(await newsAt(NOW + 61 * 60_000) > first);
});

testEach("HEY-440: a part the code host cannot give is said", [
  { name: "no readMergedPulls", more: { readMergedPulls: undefined }, repositories: [APP], says: /no readMergedPulls/ },
  { name: "no repositories", more: {}, repositories: [], says: /names no repositories/ },
], async ({ more, repositories, says }) => {
  const [, answer] = await ask(dependenciesOf(hostOf(more).codeHost, { repositories: async () => repositories }), PERIOD);
  assert.match(answer.notes.join("\n"), says);
});

test("HEY-440: a source that cannot be read costs only its own part", async () => {
  const dependencies = dependenciesOf(hostOf().codeHost);
  const { mkdirSync } = await import("node:fs");
  mkdirSync(`${dependencies.stateDir}/tickets/send-backs.jsonl`, { recursive: true });
  const [, answer] = await ask(dependencies, PERIOD);
  assert.match(answer.notes.join("\n"), /send-backs: not read/);
  assert.ok(answer.tallies.length > 0);
});

test("HEY-440: the period is the last 7 days when none is given", async () => {
  const [, answer] = await ask(dependenciesOf(hostOf().codeHost));
  assert.deepEqual([answer.since, answer.until, answer.previousSince], [NOW - 7 * DAY, NOW, NOW - 14 * DAY]);
});

test("HEY-440: before the first working-out is done, the news is empty and what was kept is left as it is", async () => {
  const dependencies = dependenciesOf({ readMergedPulls: never } as unknown as CodeHost, { wait: () => never() });
  const seededStateDirectory = present(dependencies.stateDir, "the state directory for the route test");
  mkdirSync(dirname(newsPath(seededStateDirectory)), { recursive: true });
  writeFileSync(newsPath(present(dependencies.stateDir, "the state directory for the route test")), "{\"queue manual\":1}");
  const [, answer] = await ask(dependencies, {}, "/api/retro/news");
  assert.deepEqual(answer.items, []);
  const askedStateDirectory = present(dependencies.stateDir, "the state directory for the route test");
  assert.equal(readFileSync(newsPath(askedStateDirectory), "utf8"), "{\"queue manual\":1}");
});

test("HEY-440: a merge group that failed on no test is read once", async () => {
  let reads = 0;
  const groupCommit = "no-test-group";
  const removed = pull("2026-12-25T11:00:00.000Z", { url: `https://github.com/${APP}/pull/9`, removals: [{ at: "2026-12-25T09:00:00Z", reason: "failed_checks", by: null, groupCommit }] });
  const { codeHost } = hostOf({
    async readMergedPulls(repositories, window) { return repositories.map((repository) => ({ repository, pulls: window.since.startsWith("2026-12-25") ? [removed] : [] })); },
    async readCheckLog() { reads += 1; return "##[error]Process completed with exit code 1.\n"; },
  });
  await ask(dependenciesOf(codeHost));
  await ask(dependenciesOf(codeHost));
  assert.equal(reads, 1);
});

testEach<RefusedCase>("HEY-440: a period out of reach is refused", [
  { name: "since over 17 days back", query: { since: String(NOW - 18 * DAY) }, says: /since must be/ },
  { name: "since that is no time", query: { since: "x" }, says: /since must be/ },
  { name: "until before since", query: { since: String(NOW - DAY), until: String(NOW - 2 * DAY) }, says: /until must be/ },
], async ({ query, says }) => {
  const [status, answer] = await ask(dependenciesOf(hostOf().codeHost), query);
  assert.equal(status, 400);
  assert.match(present(answer.error, "the error of the refused answer"), says);
});

testEach("HEY-440: another request, and a board with no state directory, are not the route's", [
  { name: "another path", method: "GET", path: "/api/retro/other", stateDir: "/x" },
  { name: "a write", method: "POST", path: "/api/retro", stateDir: "/x" },
  { name: "no state directory", method: "GET", path: "/api/retro", stateDir: undefined },
], async ({ method, path, stateDir }) => {
  const dependencies = dependenciesOf(hostOf().codeHost, { stateDir });
  assert.equal(await retroRoute(dependencies, { method, path, query: new URLSearchParams() }), undefined);
});

test("HEY-440: the news is worked out in the background when asked, at most once an hour, and is empty before there is an answer", async () => {
  const { codeHost, asked } = hostOf();
  let clock = NOW;
  const dependencies = dependenciesOf(codeHost, { now: () => clock });
  for (const number of [1, 2, 3]) appendSendBack(present(dependencies.stateDir, "the state directory for the route test"), { at: NOW - DAY, url: `https://github.com/${APP}/pull/${number}`, head: "h", kind: "code", reason: "untested" });
  appendSendBack(present(dependencies.stateDir, "the state directory for the route test"), { at: NOW - 20 * DAY, url: `https://github.com/${APP}/pull/9`, head: "h", kind: "code" });
  const [, first] = await ask(dependencies, {}, "/api/retro/news");
  assert.deepEqual(first.items, []);
  await new Promise((done) => setTimeout(done, 200));
  const reads = asked.length;
  const [, second] = await ask(dependencies, {}, "/api/retro/news");
  assert.deepEqual(second.items, ["untested 3 (was 0)"]);
  assert.equal(asked.length, reads);
  clock += 3_600_000;
  await ask(dependencies, {}, "/api/retro/news");
  await new Promise((done) => setTimeout(done, 200));
  assert.ok(asked.length > reads);
});

const tally = (count: number, before: number | null, more: Partial<Tally> = {}): Tally => ({ section: "queue", name: "manual", count, before, runs: ["a"], ...more });

testEach("HEY-440: what is news", [
  { name: "new at 3", item: tally(3, 0), news: true },
  { name: "new below the floor", item: tally(2, 0), news: false },
  { name: "doubled at 4", item: tally(4, 2), news: true },
  { name: "doubled below the floor", item: tally(3, 1), news: false },
  { name: "grown, not doubled", item: tally(5, 3), news: false },
  { name: "no earlier period", item: tally(9, null), news: false },
  { name: "a kind of send-back, which is no item", item: tally(9, 0, { section: "sent-back" }), news: false },
  { name: "not said, which is no reason", item: tally(9, 0, { section: "reason", name: "not said" }), news: false },
  { name: "a file, in hours", item: tally(1, 0, { section: "file", hours: 3 }), news: true },
  { name: "a file of many short waits", item: tally(9, 0, { section: "file", hours: 1 }), news: false },
], ({ item, news }) => { assert.equal(isNews(item), news); });

const whole = (items: readonly NewsItem[]) => ({ items, isWhole: true });

test("HEY-440: an item is shown for 24 hours from when it first qualified, and again once it has dropped away and come back", () => {
  const stateDirectory = temporaryDirectory("retro-news-");
  const item = { id: "queue manual", section: "queue" as const, words: "manual 3 (was 0)" };
  assert.deepEqual(shownNews(stateDirectory, whole([item]), NOW), [item.words]);
  assert.deepEqual(shownNews(stateDirectory, whole([item]), NOW + DAY - 1), [item.words]);
  assert.deepEqual(shownNews(stateDirectory, whole([item]), NOW + DAY), []);
  shownNews(stateDirectory, { items: [], isWhole: false }, NOW + 2 * DAY);
  assert.deepEqual(shownNews(stateDirectory, whole([item]), NOW + 2 * DAY), [], "a source not read forgets nothing");
  shownNews(stateDirectory, whole([]), NOW + 2 * DAY);
  assert.deepEqual(shownNews(stateDirectory, whole([item]), NOW + 3 * DAY), [item.words]);
});

const item = (name: string): NewsItem => ({ id: name, section: "queue", words: name });

test("HEY-440: at most three items are shown, the newest to qualify first", () => {
  const stateDirectory = temporaryDirectory("retro-news-");
  shownNews(stateDirectory, whole([item("a")]), NOW);
  const four = ["a", "b", "c", "d"].map(item);
  assert.deepEqual(shownNews(stateDirectory, whole(four), NOW + 1), ["b", "c", "d"]);
});

test("HEY-497: the board's own sources are read with no code host, each of them, and none is named as not read", async () => {
  const stateDirectory = temporaryDirectory("own-sources-");
  mkdirSync(dirname(newsPath(stateDirectory)), { recursive: true });
  const sources = await readOwnSources({ stateDir: stateDirectory, repositories: [APP] });
  assert.deepEqual([sources.record, sources.outcomes, sources.sendBacks, sources.waitDays, sources.stalls], [{ begun: null, events: [] }, [], [], null, []]);
  assert.deepEqual([sources.pulls, sources.removals, sources.pullsBeforeRead, sources.repositories, sources.notRead], [null, [], false, [APP], []]);
});

const idleQueue = () => ({ entries: [], max: 1, paused: true });

/** The figure `name` of the scorecard the route answers for dependencies with `more`. */
async function scorecardFigure(more: Partial<RetroRouteDependencies>, name: string) {
  const [, answer] = await ask(dependenciesOf(hostOf().codeHost, more), PERIOD);
  return present(answer.scorecard?.figures.find((figure) => figure.name === name), name);
}

/** A code host whose days hold `REMOVED` on the 25th, `more` laid over it, and the windows it was asked. */
function hostOf(more: Partial<CodeHost> = {}) {
  const asked: MergedPullsWindow[] = [];
  const codeHost = {
    async readMergedPulls(repositories: readonly string[], window: MergedPullsWindow) {
      asked.push(window);
      return repositories.map((repository) => ({ repository, pulls: window.since.startsWith("2026-12-25") ? [REMOVED] : [] }));
    },
    async readQueueFailure() { return { runId: 1, runUrl: "u", jobs: [{ name: "suite", step: null, detailsUrl: "d" }] }; },
    async readCheckLog() { return "not ok 1 - adds two\n"; },
    async readApprovedUnqueued() {
      return [{ repository: APP, complete: true, pulls: [{ url: `https://github.com/${APP}/pull/2`, removal: { at: "2026-12-26T09:00:00Z", reason: "manual" } }] }];
    },
    ...more,
  } as unknown as CodeHost;
  return { codeHost, asked };
}

test("HEY-636: the route's scorecard reads the board's queue, and reads unknown without one", async () => {
  const unread = await scorecardFigure({}, "successful tickets per day");
  assert.equal(unread.unknown, "the board's queue was not read");
  const read = await scorecardFigure({ queue: idleQueue }, "successful tickets per day");
  assert.equal(read.value, 0);
});

test("HEY-636: the news is worked out with no scorecard, so it reads no queue", async () => {
  let reads = 0;
  const dependencies = dependenciesOf(hostOf().codeHost, { queue: () => { reads += 1; return idleQueue(); } });
  await ask(dependencies, {}, "/api/retro/news");
  await new Promise((done) => { setTimeout(done, 50); });
  assert.equal(reads, 0);
  await ask(dependencies, PERIOD);
  assert.equal(reads, 1);
});

testEach("HEY-636: the route's scorecard takes its prices from the host file, the published ones with none", [
  { name: "no host file", host: null, unknown: "no successful ticket in the period" },
  { name: "a host file that names no prices", host: { tickets: {} }, unknown: "no successful ticket in the period" },
  { name: "a price table that cannot be read", host: { tickets: { prices: "none" } }, unknown: "the price table was not read" },
], async ({ host, unknown }) => {
  const hostPath = `${temporaryDirectory("retro-prices-")}/host.json`;
  if (host !== null) writeFileSync(hostPath, JSON.stringify(host));
  const settings = host === null ? undefined : { hostPath };
  const cost = await scorecardFigure({ queue: idleQueue, settings }, "cost per successful ticket");
  assert.equal(cost.unknown, unknown);
});
