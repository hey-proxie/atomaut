// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the token is a fixture string and no process is started
/**
 * This file must pass with `ATOMAUT_HOST` unset, so it imports neither `engineer-route.ts` nor `haiku-tier-report.ts`, which resolve the host's checkout on import. The one thing read from `engineer-route.ts` is its source text, and nothing here reaches the network, a live log or `gh`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { FAILURE_LEDGER_FILE, parseFailureLedger, recordFailures } from "../failures/failure-ledger.ts";
// eslint-disable-next-line unicorn/name-replacements -- temporaryDirectoryForFile is exported by lib/tmp-fixture.ts and used by many tests, so its name is changed in one repository-wide step, not in this folder
import { temporaryDirectoryForFile } from "../lib/tmp-fixture.ts";
import { createFakeProvider } from "../messaging/providers/fake-provider.ts";
import { createLedger } from "../messaging/ledger/ledger.ts";
import { TRACKER_EPIC } from "../decision-confidence-post.ts";
import type { Delivery } from "../decision-confidence-post.types.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import {
  ROUTE_FIRST_PASS_GAP, ROUTE_FIRST_PASS_GAP_POINTS, TUNING, firstPassByRoute, formatRouteGuard, guardEvents, guardVerdicts, postRouteGuard, providerRoutedRows,
  renderRouteGuardPost, routeShares, routeStartsIn, type Route,
} from "./route-guard.ts";
import type { EpicComment, OutcomeOptions, RowResult, TierRowsOptions, TrackerDelivery } from "./route-guard.types.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-10-10T12:00:00Z");
/** The report's floor for a readable rate; handed in, as the CLI hands in the report's own `MIN_RATE_ROWS`. */
const MIN_ROWS = 8;
const WINDOW = { now: NOW, windowMs: DAY };
const scratch = temporaryDirectoryForFile("route-guard-");
const files = { next: 0 };
const fresh = (name: string) => {
  files.next += 1;
  return join(scratch, `${name}-${files.next}`);
};

const outcome = (row: number, route: string, { via, at = NOW - HOUR }: OutcomeOptions) =>
  ({ use: "model-routing", id: `row-${row}`, outcome: `route ${route} window 200k via ${via} (a reason)`, at });
const provider = (row: number, route: Route, at?: number) => outcome(row, route, { via: "jev", at: at });

test("the starts by route: the provider's routes with shares, the fallback, refused and override starts apart, and the parts sum to the starts read", () => {
  const lines = [
    provider(1, "haiku/high"), provider(2, "sonnet/medium"), provider(3, "sonnet/medium"), provider(4, "sonnet/high"),
    outcome(5, "sonnet/medium", { via: "fallback" }), outcome(6, "sonnet/high", { via: "refused" }), outcome(7, "haiku/high", { via: "override" }),
    outcome(8, "opus/max", { via: "jev" }), outcome(9, "sonnet/high", { via: "magic" }),
  ];
  const reading = routeShares(lines, WINDOW);
  assert.equal(reading.starts, 9);
  assert.deepEqual(reading.provider, { "haiku/high": 1, "sonnet/medium": 2, "sonnet/high": 1 });
  assert.equal(reading.providerStarts, 4);
  assert.deepEqual(reading.apart, { fallback: 1, refused: 1, override: 1, unrecognised: 2 });
  assert.equal(reading.providerStarts + Object.values(reading.apart).reduce((a, b) => a + b, 0), reading.starts, "nothing read is dropped from the sum");
  assert.deepEqual(reading.shares, { "haiku/high": 0.25, "sonnet/medium": 0.5, "sonnet/high": 0.25 });
  assert.equal(Object.values(reading.shares ?? {}).reduce((a, b) => a + b, 0), 1);
});

test("a window holds the lines in it; a log line that is not a route is not a start; none decided by the provider is no share, not a zero", () => {
  const lines = [provider(1, "sonnet/high", NOW - 2 * DAY), provider(2, "sonnet/high", NOW - HOUR), provider(3, "sonnet/high", NOW + HOUR),
    { use: "model-routing", id: "row-2", outcome: "merged-first-pass", at: NOW }, { use: "model-routing", id: "row-2", outcome: "window too small: 3 compactions at 200k", at: NOW },
    { use: "wake-triage", id: "row-2", outcome: "route sonnet/high window 200k via jev", at: NOW }, "half a line", null];
  const reading = routeShares(lines, WINDOW);
  assert.equal(reading.starts, 1, "the old line, the future line, the verdicts, the other use and the junk are all out");
  assert.equal(reading.rows, 1);
  const none = routeShares([outcome(1, "sonnet/high", { via: "refused" })], WINDOW);
  assert.equal(none.shares, null);
  assert.equal(none.starts, 1);
});

test("a request line is not a start, and an outcome's window note, with or without its parenthesis, does not hide its route or its via", () => {
  const lines = [{ use: "model-routing", id: "row-4", answers: { score: {} }, at: NOW - 3 * HOUR },
    { use: "model-routing", id: "row-4", outcome: "route haiku/high window 100k (the Region names files=1 repositories=1; held to the ceiling of haiku) via jev (the provider's probabilities: ...)", at: NOW - 3 * HOUR + 5 },
    { use: "model-routing", id: "row-5", outcome: "route sonnet/high window 200k via fallback (the provider gave no answer)", at: NOW - 2 * HOUR },
    { use: "model-routing", id: "not-a-row", outcome: "route sonnet/high window 200k via jev", at: NOW }];
  assert.deepEqual(routeStartsIn(lines), [{ row: 4, at: NOW - 3 * HOUR + 5, route: "haiku/high", via: "jev" }, { row: 5, at: NOW - 2 * HOUR, route: "sonnet/high", via: "fallback" }]);
});

test("a row routed twice is one row under its LAST route, and a row whose last line is not the provider's is none of the provider's", () => {
  const lines = [provider(1, "sonnet/high", NOW - 5 * HOUR), provider(1, "sonnet/medium", NOW - HOUR), provider(2, "haiku/high", NOW - 4 * HOUR), outcome(2, "sonnet/high", { via: "fallback", at: NOW - HOUR }), provider(3, "sonnet/high")];
  const routed = providerRoutedRows(lines, WINDOW);
  assert.deepEqual(routed.map((start): [number, string] => [start.row, start.route]).toSorted((a, b) => a[0] - b[0]), [[1, "sonnet/medium"], [3, "sonnet/high"]]);
});

test("another tracker's row is a start of its own: counted in the starts, and never joined to the first tracker's row of the same number", () => {
  const keyed = (row: number, route: string, via = "jev") => ({ use: "model-routing", id: `row-agent-org-${row}`, outcome: `route ${route} window 200k via ${via} (a reason)`, at: NOW - HOUR });
  const lines = [provider(724, "sonnet/high"), keyed(724, "haiku/high"), keyed(725, "sonnet/medium"), keyed(726, "sonnet/high", "fallback")];
  assert.deepEqual(routeStartsIn([keyed(724, "haiku/high")]), [{ row: 724, tracker: "agent-org", at: NOW - HOUR, route: "haiku/high", via: "jev" }]);
  const reading = routeShares(lines, WINDOW);
  assert.equal(reading.starts, 4, "the three keyed lines are starts");
  assert.equal(reading.rows, 4, "agent-org#724 and the first tracker's #724 are two rows");
  assert.equal(reading.otherTracker, 3);
  assert.deepEqual(reading.provider, { "haiku/high": 1, "sonnet/medium": 1, "sonnet/high": 1 });
  assert.equal(reading.apart.fallback, 1);
  const routed = providerRoutedRows(lines, WINDOW);
  assert.equal(routed.length, 3, "a keyed row is not the first tracker's row of the same number, so neither takes the other's last route");
  const tiers = firstPassByRoute(routed, new Map<number, RowResult>([[724, merged(0)]]), 1);
  assert.deepEqual({ routed: tiers["sonnet/high"].routed, merged: tiers["sonnet/high"].merged, other: tiers["sonnet/high"].otherTracker }, { routed: 1, merged: 1, other: 0 });
  assert.deepEqual({ routed: tiers["haiku/high"].routed, merged: tiers["haiku/high"].merged, other: tiers["haiku/high"].otherTracker, open: tiers["haiku/high"].open }, { routed: 0, merged: 0, other: 1, open: 0 });
  assert.equal(tiers["sonnet/medium"].otherTracker, 1);
  const text = formatRouteGuard({ shares: reading, tiers, verdicts: guardVerdicts(tiers, MIN_ROWS), minRows: MIN_ROWS });
  assert.match(text, /4 route lines on 4 rows; 3 of the lines are another tracker's rows\./);
  assert.match(text, /haiku\/high: 0 routed, none merged.*; 1 of another tracker's rows not read/);
});

const merged = (rejections = 0): RowResult => ({ merged: true, rejections });
const verdictOf = (tiers: ReturnType<typeof reading>, route: string) => guardVerdicts(tiers, MIN_ROWS).find((v) => v.route === route);
function reading(parts: ReturnType<typeof tierRows>[]) {
  const starts = parts.flatMap((part) => part.starts);
  const results = new Map(parts.flatMap((part) => [...part.results]));
  return firstPassByRoute(starts, results, MIN_ROWS);
}
/**
 * `rowCount` rows of one route numbered from `from`, `firstPass` of them merged at once and the rest after a rejection.
 * @param route the route the rows are routed to
 * @param from the first row number
 * @param options how many rows there are, and how many of them merge at once
 * @param options.rowCount how many rows there are
 * @param options.firstPass how many of them merge at once
 */
function tierRows(route: Route, from: number, { rowCount, firstPass }: TierRowsOptions) {
  const starts = Array.from({ length: rowCount }, (_, i) => ({ row: from + i, at: NOW - HOUR, route, via: "jev" }));
  const results = new Map<number, RowResult>(starts.map((start, i) => [start.row, merged(i < firstPass ? 0 : 1)]));
  return { starts, results };
}

test("a lower tier 6 points under Sonnet/high's files one incident, and 4 points under files none", () => {
  const over = guardVerdicts(reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("sonnet/medium", 100, { rowCount: 50, firstPass: 47 })]), MIN_ROWS);
  const events = guardEvents(over);
  assert.equal(events.length, 1, "6 points under: one incident");
  assert.equal(events[0].classKey, ROUTE_FIRST_PASS_GAP);
  assert.match(events[0].ref, /^sonnet\/medium /);
  const under = guardVerdicts(reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("sonnet/medium", 100, { rowCount: 50, firstPass: 48 })]), MIN_ROWS);
  assert.deepEqual(guardEvents(under), [], "4 points under: none");
  const sixPoints = over.find((v) => v.route === "sonnet/medium");
  assert.ok(sixPoints?.state === "breach" && Math.round(sixPoints.gapPoints) === 6, JSON.stringify(sixPoints));
});

test("exactly 5 points under is not MORE than 5, and 5 points the other side of it is, on rates a float would get wrong", () => {
  const exact = reading([tierRows("sonnet/high", 1, { rowCount: 20, firstPass: 20 }), tierRows("haiku/high", 100, { rowCount: 20, firstPass: 19 })]);
  assert.equal(ROUTE_FIRST_PASS_GAP_POINTS, 5);
  assert.equal(verdictOf(exact, "haiku/high")?.state, "ok");
  assert.ok((1 - 19 / 20) * 100 > ROUTE_FIRST_PASS_GAP_POINTS, "positive control: the float form of the same gap IS over 5, so the integer comparison is what held");
  const past = reading([tierRows("sonnet/high", 1, { rowCount: 20, firstPass: 20 }), tierRows("haiku/high", 100, { rowCount: 20, firstPass: 18 })]);
  assert.equal(verdictOf(past, "haiku/high")?.state, "breach");
});

test("a tier under the floor of merged rows is not readable and files none, whatever its rate; so is a baseline under it", () => {
  const few = reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("haiku/high", 100, { rowCount: MIN_ROWS - 1, firstPass: 0 })]);
  const haiku = verdictOf(few, "haiku/high");
  assert.ok(haiku?.state === "not-readable" && /7 merged rows, under 8/.test(haiku.why), JSON.stringify(haiku));
  assert.deepEqual(guardEvents(guardVerdicts(few, MIN_ROWS)), []);
  const atFloor = reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("haiku/high", 100, { rowCount: MIN_ROWS, firstPass: 0 })]);
  assert.equal(verdictOf(atFloor, "haiku/high")?.state, "breach");
  const noBaseline = reading([tierRows("sonnet/high", 1, { rowCount: MIN_ROWS - 1, firstPass: MIN_ROWS - 1 }), tierRows("sonnet/medium", 100, { rowCount: 20, firstPass: 0 })]);
  const medium = verdictOf(noBaseline, "sonnet/medium");
  assert.ok(medium?.state === "not-readable" && /baseline/.test(medium.why), JSON.stringify(medium));
  assert.deepEqual(guardEvents(guardVerdicts(noBaseline, MIN_ROWS)), []);
});

test("a tier ahead of Sonnet/high's is ok, and Sonnet/high is never a tier the guard files against", () => {
  const ahead = reading([tierRows("sonnet/high", 1, { rowCount: 20, firstPass: 10 }), tierRows("sonnet/medium", 100, { rowCount: 20, firstPass: 20 }), tierRows("haiku/high", 200, { rowCount: 20, firstPass: 10 })]);
  const verdicts = guardVerdicts(ahead, MIN_ROWS);
  assert.deepEqual(verdicts.map((v) => [v.route, v.state]), [["haiku/high", "ok"], ["sonnet/medium", "ok"]]);
  assert.deepEqual(guardEvents(verdicts), []);
});

test("an open row, an unmerged close and an unresolved close are counted apart and none is a merged row", () => {
  const starts = [11, 12, 13, 14, 15].map((row) => ({ row, at: NOW, route: "sonnet/medium", via: "jev" }));
  const results = new Map<number, RowResult>([[11, merged(0)], [12, merged(2)], [13, { merged: false, rejections: 0 }], [14, { merged: false, rejections: 0, unresolved: true }]]);
  const tier = firstPassByRoute(starts, results, 2)["sonnet/medium"];
  assert.deepEqual({ ...tier }, { route: "sonnet/medium", routed: 5, otherTracker: 0, merged: 2, firstPass: 1, closedUnmerged: 1, unresolved: 1, open: 1, readable: true });
});

test("two tiers in breach file two incidents, each naming its tier; a second day's reading files none, and the ledger holds one line each", () => {
  const verdicts = guardVerdicts(reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("sonnet/medium", 100, { rowCount: 50, firstPass: 40 }), tierRows("haiku/high", 200, { rowCount: 50, firstPass: 30 })]), MIN_ROWS);
  const logPath = fresh("failure-ledger");
  const first = recordFailures({ logPath, events: guardEvents(verdicts), now: NOW, report: () => {} });
  assert.deepEqual([first.appended, first.skipped], [2, 0]);
  const second = recordFailures({ logPath, events: guardEvents(verdicts), now: NOW + DAY, report: () => {} });
  assert.deepEqual([second.appended, second.skipped], [0, 2], "the same breach a day later is not a second incident");
  const entries = parseFailureLedger(readFileSync(logPath, "utf8"));
  assert.equal(entries.length, 2);
  assert.ok(entries.every((entry) => entry.classKey === ROUTE_FIRST_PASS_GAP));
  assert.deepEqual(entries.map((entry) => entry.ref.split(" ", 1)[0]).toSorted((a, b) => Number(a > b) - Number(a < b)), ["haiku/high", "sonnet/medium"]);
  assert.ok(FAILURE_LEDGER_FILE.length > 0);
});

test("an incident names the constants to change, in the direction that sends fewer rows down, and every one is a constant engineer-route.ts exports", () => {
  const source = readFileSync(new URL("./engineer-route.ts", import.meta.url), "utf8");
  const isExported = (name: string): boolean => new RegExp(`^export const ${name} =`, "m").test(source);
  const named = Object.values(TUNING).flatMap((text) => text.match(/[A-Z][A-Z_]{6,}/g) ?? []);
  assert.deepEqual([...named].toSorted((a, b) => Number(a > b) - Number(a < b)), ["HAIKU_MIN_P_MECHANICAL", "HAIKU_MIN_P_SCORE", "MEDIUM_MAX_P_SUBSYSTEMS", "MEDIUM_MIN_P_SCORE"], "the four the row names");
  for (const name of named) assert.ok(isExported(name), `${name} is not exported by engineer-route.ts`);
  assert.ok(!isExported("HAIKU_MIN_P_NOTHING"));
  assert.match(TUNING["sonnet/medium"], /lower MEDIUM_MAX_P_SUBSYSTEMS/);
  assert.match(source, /MEDIUM_MAX_P_SUBSYSTEMS = 0\.5;/);
  const verdicts = guardVerdicts(reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("sonnet/medium", 100, { rowCount: 50, firstPass: 40 })]), MIN_ROWS);
  const ceiling = guardEvents(verdicts)[0].ref;
  assert.match(ceiling, /raise MEDIUM_MIN_P_SCORE and lower MEDIUM_MAX_P_SUBSYSTEMS in engineer-route\.ts$/);
  assert.ok(!/[\t\r\n]/.test(ceiling), "a ledger ref carries no tab or newline");
});

const FIXTURE = (() => {
  const lines = [provider(1, "haiku/high"), outcome(2, "sonnet/high", { via: "refused" })];
  const tiers = reading([tierRows("sonnet/high", 1, { rowCount: 50, firstPass: 50 }), tierRows("sonnet/medium", 100, { rowCount: 50, firstPass: 40 })]);
  return { shares: routeShares(lines, WINDOW), tiers, verdicts: guardVerdicts(tiers, MIN_ROWS), minRows: MIN_ROWS };
})();

test("the reading prints the starts and the guard; a first-pass read that failed says so and shows no figure", () => {
  const text = formatRouteGuard(FIXTURE);
  assert.match(text, /haiku\/high 1 \(100%\)/);
  assert.match(text, /not the provider's: refused 1/);
  assert.match(text, /sonnet\/medium: OVER THE LINE, 20 points under sonnet\/high; raise MEDIUM_MIN_P_SCORE and lower MEDIUM_MAX_P_SUBSYSTEMS/);
  assert.match(text, /haiku\/high: not readable -- haiku\/high has 0 merged rows, under 8/);
  const unread = formatRouteGuard({ ...FIXTURE, unread: "gh could not be reached" });
  assert.match(unread, /NOT READ: gh could not be reached/);
  assert.ok(!/OVER THE LINE|first pass \(/.test(unread), "no figure it did not see");
});

test("the post asks nothing: no question mark, even from a route text that carries one", () => {
  const text = renderRouteGuardPost({ ...FIXTURE, unread: "why did it fail?" });
  assert.ok(!text.includes("?"), text);
  assert.match(text, /why did it fail/, "positive control: the text was there and the mark was what went");
  assert.match(text, /nothing here needs an answer/);
});

afterEach(() => forgetActivation());

/** The delivery's own program, which the test never runs: the comment is posted through the code host's rows. */
const refusedRun = (): string => { throw new Error("the post runs on the code host's rows, not on a program of its own"); };

/**
 * The fake code host holding the epic the post lands on, and the tracker delivery. The delivery's own `run` throws, because the comment is posted through the code host's rows, which the plugin's own tests cover.
 *
 * @param comments the comments the epic already carries
 */
function epicHost(comments: EpicComment[] = []) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = "a11ign/a11ign";
  host.rowsWorld.rows.set(TRACKER_EPIC, fakeRow(host.rowsWorld, TRACKER_EPIC, { comments: comments.map((comment, i) => ({ id: 9000 + i, ...comment })) }));
  substituteCodeHost(host);
  return { host, epic: host.rowsWorld.rows.get(TRACKER_EPIC)!, delivery: { via: "tracker", repo: "a11ign/a11ign", run: refusedRun } as TrackerDelivery };
}

test("one post per day on the epic, carrying its own marker; nothing at all without a provider", async () => {
  const text = renderRouteGuardPost(FIXTURE);
  const { epic, delivery } = epicHost();
  const sent = await postRouteGuard({ text, providerDeclared: true, delivery, now: NOW });
  assert.ok(sent.posted && sent.destination === "tracker-comment" && sent.ref === String(epic.comments[0].id), JSON.stringify(sent));
  assert.equal(epic.comments.length, 1, "one comment on the epic");
  const body = epic.comments[0].body;
  assert.ok(body.startsWith("<!-- route-guard-post: 2026-10-10 -->\n"), body);
  assert.ok(body.endsWith(text));
  const again = await postRouteGuard({ text, providerDeclared: true, delivery, now: NOW + HOUR });
  assert.deepEqual(again, { posted: false, why: "already-posted" });
  assert.equal(epic.comments.length, 1, "the day's comment is there, so nothing is posted twice");
  const present = epicHost([{ body: "<!-- route-guard-post: 2026-10-10 -->\nearlier", createdAt: "2026-10-10T06:00:00Z" }]);
  assert.deepEqual(await postRouteGuard({ text, providerDeclared: true, delivery: present.delivery, now: NOW }), { posted: false, why: "already-posted" });
  assert.equal(present.epic.comments.length, 1);
  const none = epicHost();
  assert.deepEqual(await postRouteGuard({ text, providerDeclared: false, delivery: none.delivery, now: NOW }), { posted: false, why: "no-provider" });
  assert.deepEqual(none.epic.comments, []);
  const yesterday = epicHost([{ body: "<!-- route-guard-post: 2026-10-09 -->\nyesterday", createdAt: "2026-10-09T06:00:00Z" }]);
  const yesterdayPost = await postRouteGuard({ text, providerDeclared: true, delivery: yesterday.delivery, now: NOW });
  assert.ok(yesterdayPost.posted, "yesterday's comment is not today's: the next UTC day posts again");
});

test("through the messenger the post is one announcement a day, keyed by the day", async () => {
  const provider_ = createFakeProvider({ capabilities: { destinations: 2 } });
  const delivery: Delivery = { via: "messenger", provider: provider_, ledger: createLedger({ path: fresh("ledger.jsonl"), now: () => NOW }) };
  const text = renderRouteGuardPost(FIXTURE);
  const first = await postRouteGuard({ text, providerDeclared: true, delivery, now: NOW });
  assert.ok(first.posted && first.destination === "channel", JSON.stringify(first));
  assert.equal(first.posted && first.key, "summary:route-guard:2026-10-10");
  assert.deepEqual(await postRouteGuard({ text, providerDeclared: true, delivery, now: NOW + HOUR }), { posted: false, why: "already-posted" });
  assert.equal(provider_.sent.length, 1);
  const next = await postRouteGuard({ text, providerDeclared: true, delivery, now: NOW + DAY });
  assert.ok(next.posted, "the next UTC day posts again");
  assert.equal(provider_.sent.length, 2);
});
