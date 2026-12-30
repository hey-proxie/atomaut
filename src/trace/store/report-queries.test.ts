/** HEY-565: every report says the same from the lines the index selects as from the whole store that `readStore` reads */
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PullRequest } from "../../readings/wakes-per-row.ts";
import { aggregate } from "../aggregate/report.ts";
import { budgetedGh } from "../github-reads/github-budget.ts";
import { countingGh } from "../github-reads/github-events.ts";
import { githubEventsOfMerged, githubEventsOfNamed } from "../github-reads/github-merged-reads.ts";
import { heldForNamed, storedOfGithub } from "../github-reads/trace-github-reading.ts";
import { mainManagerSpend, managerSpendReading } from "../reports/manager-spend.ts";
import { buildMap } from "../reports/map.ts";
import { mapSubjects, ofMap, readRowStore, readSourcesStore } from "../reports/report-reading.ts";
import { subjectsOf } from "../reports/trace-row-report.ts";
import { heldTotalsOf } from "../reports/trace-row-report/held-totals.ts";
import { wakeCache } from "../reports/wake-cache.ts";
import { openTraceIndex, outcomeSplit, readStore } from "../store.ts";
import type { TraceEvent } from "./event-types.ts";
import { indexPathOf, openIndexDatabase } from "./index-database.ts";
import { eventsAbout, eventsOfKinds, mapEvents, REPORT_QUERIES, reportedEvents } from "./report-queries.ts";
import { costBy } from "./spend/cost-report.ts";
import { repriceEvents } from "./spend/reprice.ts";
import { eventsForRow } from "./subjects/events-for-row.ts";

const ROW_REPO = "o/r";
const DAY = "2026-10-10";
const T0 = Date.parse(`${DAY}T00:00:00Z`);
const MINUTE = 60_000;
const at = (minute: number) => T0 + minute * MINUTE;
const WINDOW = { from: T0, to: T0 + 24 * 60 * MINUTE };
const NOW = WINDOW.to;
const MODEL = "claude-sonnet-5-5";
const tokens = (input: number) => ({ input, output: 10, cacheRead: 1000, cacheWrite5m: 0, cacheWrite1h: 500 });

const base = (id: string, kind: string, extra: Record<string, unknown>) => ({
  id, kind, source: "transcript", session: "worker-9001", row: null, pr: null, repo: null, cause: null, causeKey: null, wakeId: null, ...extra,
}) as unknown as TraceEvent;
const turn = (id: string, minute: number, extra: Record<string, unknown> = {}) => base(id, "turn", { at: at(minute), model: MODEL, tokens: tokens(7), transcript: "t-9001", ...extra });
const wake = (id: string, minute: number, extra: Record<string, unknown> = {}) => base(id, "wake", { at: at(minute), source: "wake-ledger", wakeId: id, ...extra });
const github = (kind: string, minute: number, extra: Record<string, unknown>) => base(`gh:${kind}:${minute}`, kind, { at: at(minute), source: "github", session: "github", ...extra });
const ghCall = (id: string, minute: number, extra: Record<string, unknown> = {}) => base(id, "gh_call", {
  at: at(minute), source: "gh-ledger", session: "gh-ledger", account: "workers", resource: "graphql", cost: 2, script: "gate.ts", keyedBy: "none", unkeyed: "script", ...extra,
});

/** Every kind: turns on one row, on several, on rows and pull requests only touched; a compaction with a subagent's turn and an unpriced one after it; a row nothing merged. */
const EVENTS = [
  wake("wake:asked", 10, { row: 9001, cause: "ready-row-unclaimed", causeKey: "worker-9001/ready-row-unclaimed/row-9001", outcome: "wrote" }),
  turn("turn:row", 11, { row: 9001, wakeId: "wake:asked", cause: "ready-row-unclaimed" }),
  turn("turn:rows", 12, { rows: [9001, 9002], session: "orchestrator", transcript: "t-lead" }),
  turn("turn:touched-row", 13, { touchedRows: [9002], session: "ceo", transcript: "t-ceo" }),
  turn("turn:touched-pr", 14, { touchedPrs: [5], session: "liaison", transcript: "t-liaison" }),
  turn("turn:prs", 15, { prs: [5, 6], session: "orchestrator", transcript: "t-lead" }),
  turn("turn:before-window", -600, { row: 9001 }),
  base("compaction:1", "compaction", { at: at(16), row: 9001, wakeId: "wake:asked", transcript: "t-9001" }),
  turn("turn:sidechain", 17, { sidechain: true }),
  turn("turn:no-tokens", 17.5, { tokens: undefined }),
  turn("turn:after", 18, { row: 7777, tokens: tokens(11) }),
  turn("turn:after-same-time", 18, { row: 7778, tokens: tokens(13) }),
  turn("turn:later", 19, { row: 7779, tokens: tokens(17) }),
  wake("wake:other", 20, { row: 8000, causeKey: "worker-8000/blocker-cleared/row-8000" }),
  turn("turn:other-row", 21, { row: 8000, session: "worker-8000", transcript: "t-8000" }),
  github("filed", 1, { row: 9001 }),
  github("labeled", 2, { row: 9001, name: "blocked" }),
  github("unlabeled", 3, { row: 9001, name: "blocked" }),
  github("claimed", 4, { row: 9001, claimant: "worker-9001" }),
  github("released", 5, { row: 9002, claimant: "worker-9002" }),
  github("opened", 22, { pr: 5 }),
  github("head_moved", 21.5, { pr: 5, headSha: "abcdef0123" }),
  github("ready_for_review", 23, { pr: 5 }),
  github("reviewed", 24, { pr: 5, state: "APPROVED", headSha: "abcdef0123" }),
  github("ci_run", 25, { pr: 5, name: "ci", state: "success", startedAt: at(24), completedAt: at(25), headSha: "abcdef0123" }),
  github("added_to_merge_queue", 26, { pr: 5 }),
  github("removed_from_merge_queue", 27, { pr: 5, outcome: "unmerged" }),
  github("merged", 30, { pr: 5 }),
  github("closed", 31, { row: 9001 }),
  github("merged", 32, { pr: 5, repo: "other" }),
  base("deferral:1", "deferral", { at: at(28), source: "deferral-log", session: "orchestrator", pr: 5, startedAt: at(27), how: "delivered", causeKey: "orchestrator/pr-review-blocked/pr-5" }),
  ghCall("gh-call:row", 11, { row: 9001, session: "worker-9001", keyedBy: "session", unkeyed: undefined }),
  ghCall("gh-call:script", -700),
  ghCall("gh-call:no-turn", 12, { unkeyed: "no-turn", resource: "core", account: "leads" }),
];

const PULLS = [
  { repo: ROW_REPO, number: 5, body: "Closes #9001", createdAt: new Date(at(22)).toISOString(), mergedAt: new Date(at(30)).toISOString() },
  { repo: "o/other", number: 5, body: "nothing", createdAt: new Date(at(22)).toISOString(), mergedAt: new Date(at(32)).toISOString() },
] as unknown as PullRequest[];

const lineOf = (event: TraceEvent) => `${JSON.stringify(event)}\n`;

const priced = (events: TraceEvent[]) => repriceEvents(events);
const aggregated = (events: TraceEvent[]) => aggregate({ events, pulls: PULLS, rowRepo: ROW_REPO, now: NOW, since: T0, held: { from: T0, basis: "fixture" } });
const cached = (events: TraceEvent[]) => wakeCache({ events: priced(events), window: WINDOW });
const split = (events: TraceEvent[]) => outcomeSplit({ events, window: WINDOW });
const spent = (events: TraceEvent[]) => managerSpendReading(events, { day: DAY, sessions: ["ceo", "liaison"] });

test("the map is the same page, and the events it asks for are not the whole store", () => {
  const { store, whole } = bothWays();
  using index = openTraceIndex(store);
  const selected = mapEvents(index, mapSubjects(PULLS, ROW_REPO, WINDOW));
  const page = (events: TraceEvent[]) => buildMap({ events: priced(events), pulls: PULLS, rowRepo: ROW_REPO, window: WINDOW, generatedAt: NOW });
  assert.equal(page(selected), page(whole));
  const ids = new Set(selected.map((event) => event.id));
  assert.deepEqual([ids.has("turn:after"), ids.has("turn:after-same-time"), ids.has("turn:later"), ids.has("turn:other-row")], [true, true, false, false], "the turns of the millisecond after the compaction, and none past it");
  assert.equal(selected.length, ids.size, "each event once");
  assert.match(page(whole), /1× \$0\.0/, "positive control: the compaction loop is priced");
});

test("the turn after a compaction is read though nothing else of the compaction's session is about a row of the map", () => {
  const store = join(temporaryDirectory("report-queries-compaction-"), "events.ndjson");
  writeFileSync(store, [base("compaction:alone", "compaction", { at: at(1), row: 9001, session: "s" }), turn("turn:elsewhere", 2, { row: 7777, session: "s" })].map(lineOf).join(""));
  using index = openTraceIndex(store);
  assert.deepEqual(mapEvents(index, { rows: [9001], prs: [] }).map((event) => event.id), ["compaction:alone", "turn:elsewhere"]);
});

test("the map asks for the rows its own repository merged and the pull requests that close them, and none another repository merged", () => {
  const pulls = [PULLS[0], { ...PULLS[0], number: 8, body: "Closes o/other#9002" }, { ...PULLS[0], number: 9, body: "Closes o/r#9003" }, { ...PULLS[0], number: 10, body: "" }] as unknown as PullRequest[];
  assert.deepEqual(mapSubjects(pulls, ROW_REPO, WINDOW), { rows: [9001, 9003], prs: [5, 9] });
});

const MERGED_PULL = {
  number: 5, body: "Closes #9001", created_at: new Date(at(22)).toISOString(), merged_at: new Date(at(30)).toISOString(), updated_at: new Date(at(30)).toISOString(), user: { login: "someone" }, head: { sha: "abcdef0123" },
};

/** What `gh api -i` answers for the map's reading: the first path that matches names the answer, and any other path is the one merged pull request. */
const GH_ANSWERS: [RegExp, unknown][] = [[/\/pulls$/, [MERGED_PULL]], [/check-runs/, { check_runs: [] }], [/\/(?:timeline|reviews|issues|comments|files|commits)$/, []]];

const answerGh: StandIn = ({ args }) => ({ stdout: ghReply(args) });

/**
 * The reply of one `gh api -i` call.
 * @param commandArguments what `gh` was started with
 */
function ghReply(commandArguments: readonly string[]): string {
  const path = commandArguments.find((word) => word.startsWith("repos/")) ?? "";
  const [, body] = GH_ANSWERS.find(([pattern]) => pattern.test(path)) ?? [null, MERGED_PULL];
  return `HTTP/2.0 200 OK\nX-Ratelimit-Resource: core\nX-Ratelimit-Remaining: 5000\n\n${JSON.stringify(body)}`;
}

test("what `--map` reads after GitHub is what draws the same page as the whole store", () => {
  const { store } = bothWays();
  const declaration = { code: [{ repo: ROW_REPO }], tracker: [{ repo: ROW_REPO }], dora: [] } as unknown as Parameters<typeof readSourcesStore>[0]["declaration"];
  const reading = { storePath: store, select: ofMap, declaration, rowRepo: ROW_REPO, since: T0, now: NOW, budget: 100 };
  const read = answeringProgramsSync(answerGh, () => readSourcesStore(reading));
  const page = (events: TraceEvent[]) => buildMap({ events: priced(events), pulls: read.github.pulls, rowRepo: ROW_REPO, window: WINDOW, generatedAt: NOW });
  assert.equal(read.github.pulls.length, 1, "positive control: the listing answered");
  const whole = page(readStore(store));
  assert.equal(page(read.events), whole);
});

test("a deferral with no start time is held from when it was written", () => {
  const held = [base("deferral:no-start", "deferral", { at: at(5) })];
  assert.equal(heldTotalsOf(held).deferrals.earliest, at(5));
});

test("one row's events, its waterfall subjects and the text footer are the same", () => {
  const { store } = bothWays();
  const gh = countingGh((commandArguments) => (commandArguments[0].includes("/timeline") ? [] : { created_at: new Date(at(22)).toISOString(), user: { login: "someone" } }));
  const read = readRowStore({ storePath: store, rows: [9001], prs: [5], rowRepo: ROW_REPO, gh, isText: true });
  const whole = readStore(store);
  const expected = eventsForRow(whole, { rows: [9001], prs: [5] });
  assert.deepEqual(read.events, expected);
  assert.deepEqual(subjectsOf({ rows: [9001], prs: [5], number: 5, events: read.events }), subjectsOf({ rows: [9001], prs: [5], number: 5, events: expected }));
  assert.deepEqual(read.held, heldTotalsOf(whole), "the footer counts each id once, at its last copy");
  assert.equal(read.github.added, 2, "positive control: GitHub's two events went into the store");
  assert.equal(readRowStore({ storePath: store, rows: [9001], prs: [5], rowRepo: ROW_REPO, gh, isText: false }).held, undefined, "`--json` and `--html` print no footer, and count none");
});

test("an unfinished last line is left out of the footer", () => {
  const { store } = bothWays();
  const whole = heldTotalsOf(readStore(store));
  appendFileSync(store, JSON.stringify(ghCall("gh-call:half", 40)));
  const gh = countingGh((commandArguments) => (commandArguments[0].includes("/timeline") ? [] : { created_at: new Date(at(22)).toISOString() }));
  assert.equal(readRowStore({ storePath: store, rows: [], prs: [], rowRepo: ROW_REPO, gh, isText: true }).held?.calls.all, whole.calls.all);
});

test("an event is read from the last copy of its id after a correction, and the entry the correction left behind selects nothing wrong", () => {
  const { store, whole } = bothWays();
  using index = openTraceIndex(store);
  for (const rows of [[8000], [8001]]) assert.deepEqual(eventsForRow(eventsAbout(index, { rows, prs: [] }), { rows, prs: [] }), eventsForRow(whole, { rows, prs: [] }));
  assert.equal(eventsAbout(index, { rows: [9001], prs: [] }).find((event) => event.id === "turn:row")?.tokens?.input, 70);
});

test("GitHub is read for the same subjects: what the store has merged, closed and filed, and the wakes since the window's start", () => {
  const { store, whole } = bothWays();
  using index = openTraceIndex(store);
  const gh = countingGh((commandArguments) => (commandArguments[0].includes("/timeline") || commandArguments[0].includes("check-runs") ? [] : { created_at: new Date(at(1)).toISOString() }));
  const pulls = [...PULLS, { ...PULLS[0], number: 6, body: "Closes #9002" }];
  const merged = (held: TraceEvent[]) => githubEventsOfMerged({ pulls, rowRepo: ROW_REPO, held, gh });
  assert.deepEqual(merged(storedOfGithub(index)), merged(whole));
  const named = (held: TraceEvent[]) => githubEventsOfNamed({ held, since: at(0), rowRepo: ROW_REPO, gh: budgetedGh({ gh: Object.assign(gh, { rate: { resource: "core", remaining: 5000 } }), budget: 100 }) });
  const fromIndex = named(heldForNamed(index, at(0)));
  assert.deepEqual(fromIndex, named(whole));
  assert.deepEqual(fromIndex.events.map((event) => event.row), [8000], "positive control: the open row a wake names is read, the closed one is not");
});

test("the aggregate, the wake cache, the wake outcomes, manager-spend and cost are the same", () => {
  const { store, whole } = bothWays();
  using index = openTraceIndex(store);
  assert.deepEqual(aggregated(eventsOfKinds(index)), aggregated(whole));
  assert.deepEqual(cached(eventsOfKinds(index, { kinds: ["turn", "wake", "compaction"] })), cached(whole));
  assert.deepEqual(split(eventsOfKinds(index, { kinds: ["wake"], from: WINDOW.from, to: WINDOW.to })), split(whole));
  assert.deepEqual(spent(reportedEvents(store, { kinds: ["turn", "wake"], from: WINDOW.from, to: WINDOW.to }).events), spent(whole));
  const costed = reportedEvents(store, { kinds: ["turn"], from: at(12) });
  assert.deepEqual(costBy(priced(costed.events), "row", at(12)), costBy(priced(whole), "row", at(12)));
  assert.equal(costed.count, whole.length, "every event of the store is counted, not only those read");
  assert.equal(split(whole).total.wakes, 2, "positive control: the window holds the wakes");
});

test("no report query scans a table of the store, and each uses the index made for it", () => {
  const { store } = bothWays();
  const database = openIndexDatabase(store);
  const planOf = (query: string) => database.db.prepare(`EXPLAIN QUERY PLAN ${query}`).all(...Array.from({ length: query.split("?").length - 1 }, () => "[1]")).map((row) => String(row.detail));
  const plans = Object.fromEntries(Object.entries(REPORT_QUERIES).map(([name, query]) => [name, planOf(query)]));
  database.db.close();
  for (const [name, plan] of Object.entries(plans)) assert.deepEqual(plan.filter((step) => /^SCAN (?:events|about)\b(?!.*USING)/.test(step)), [], `${name}: ${plan.join("; ")}`);
  assert.match(plans.about.join("; "), /SEARCH about USING PRIMARY KEY/);
  assert.match(plans.ofKinds.join("; "), /USING INDEX events_kind/);
  assert.match(plans.ofEveryKind.join("; "), /USING INDEX events_kind/);
  assert.match(plans.turnsAfter.join("; "), /USING INDEX events_session/);
});

const costed = (path: string) => {
  const read = reportedEvents(path, { kinds: ["turn"] });
  return { count: read.count, report: costBy(priced(read.events), "session") };
};

/** What `trace manager-spend` prints for the store at `path`. */
async function spendOf(path: string): Promise<string> {
  const run = await inProcess(() => mainManagerSpend(["manager-spend", "--day", DAY, "--store", path]));
  return run.stdout;
}

test("a store with no index gives `cost` and `manager-spend` what one with an index does, and none is left beside it", async () => {
  const { store } = bothWays();
  const copy = join(temporaryDirectory("report-queries-copy-"), "events.ndjson");
  writeFileSync(copy, readFileSync(store));
  const [fromCopy, fromIndex] = [await spendOf(copy), await spendOf(store)];
  assert.equal(fromCopy, fromIndex);
  assert.match(fromIndex, /Read once per event id/);
  assert.deepEqual(costed(copy), costed(store));
  assert.equal(existsSync(indexPathOf(copy)), false);
  const missing = join(temporaryDirectory("report-queries-none-"), "events.ndjson");
  assert.deepEqual(reportedEvents(missing, {}), { events: [], count: 0 });
  assert.equal(existsSync(missing), false, "a missing store is not created");
});

/** A store with an index, and one event appended after it was built, which only a use of the index or a read of the file finds. */
function indexedStore(): string {
  const { store } = bothWays();
  appendFileSync(store, lineOf(turn("turn:since", 50, { row: 9001 })));
  return store;
}

/** The store, read both ways: `whole` is what `readStore` gives, after the index has caught up with the file. */
function bothWays() {
  const store = fixtureStore();
  openTraceIndex(store).close();
  return { store, whole: readStore(store) };
}

/** A store written the ways one is written: through the index, with a correction that moves an event off its row, then appended without it, as the receiver does, a duplicate included. */
function fixtureStore(): string {
  const store = join(temporaryDirectory("report-queries-"), "events.ndjson");
  writeFileSync(store, "");
  {
    using index = openTraceIndex(store);
    index.upsert(EVENTS);
    index.upsert([turn("turn:other-row", 21, { row: 8001, session: "worker-8000", transcript: "t-8000" }), turn("turn:row", 11, { row: 9001, wakeId: "wake:asked", cause: "ready-row-unclaimed", tokens: tokens(70) })]);
  }
  appendFileSync(store, [EVENTS[0], EVENTS[2], base("api:1", "api_request", { at: at(16), source: "otel", querySource: "compact" }), turn("turn:received", 33, { rows: [9001] }), ghCall("gh-call:received", 34), EVENTS.find((event) => event.id === "gh-call:row") as TraceEvent].map(lineOf).join(""));
  return store;
}

const versionAt = (store: string) => {
  const database = openIndexDatabase(store);
  const version = database.db.prepare("PRAGMA user_version").get();
  database.db.close();
  return Number(version?.user_version);
};

const skipAsRoot = process.getuid?.() === 0 ? "root writes a read-only file" : false;

test("`cost` reads a store it cannot write, though it has an index", { skip: skipAsRoot }, () => {
  const store = indexedStore();
  chmodSync(store, 0o444);
  assert.equal(reportedEvents(store, { kinds: ["turn"] }).count, readStore(store).length);
});

test("`cost` does not build an index again: one of an older version, or one copied beside a copy of its store, is left as it was", () => {
  const old = indexedStore();
  const database = openIndexDatabase(old);
  database.db.exec("PRAGMA user_version = 1");
  database.db.close();
  assert.equal(reportedEvents(old, {}).count, readStore(old).length);
  assert.equal(versionAt(old), 1);
  const store = indexedStore();
  const copy = join(temporaryDirectory("report-queries-moved-"), "events.ndjson");
  copyFileSync(store, copy);
  copyFileSync(indexPathOf(store), indexPathOf(copy));
  const before = readFileSync(indexPathOf(copy));
  assert.equal(reportedEvents(copy, {}).count, readStore(copy).length);
  assert.ok(readFileSync(indexPathOf(copy)).equals(before), "the copied index is not of this file, and is not written");
});

test("an event with no time is counted when no span is asked for, as `readStore` gives it", () => {
  const { store } = bothWays();
  appendFileSync(store, lineOf({ ...turn("turn:no-time", 1), at: null } as unknown as TraceEvent));
  const has = (from?: number) => reportedEvents(store, { kinds: ["turn"], from }).events.some((event) => event.id === "turn:no-time");
  assert.deepEqual([has(), has(T0)], [true, false]);
});
