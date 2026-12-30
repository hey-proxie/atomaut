/**
 * `readClosedRows` reads the window as a connection of the rows UPDATED since it opened, not the newest CREATED, which never reaches a row closed early in it.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { REPO as REPO_OF_TRACKER } from "../../project/project-identity.ts";
import { type RowMeasures } from "../../trace/reports/haiku-tier-report.types.ts";
import { CLOSED_ROWS_LIMIT, closedRowOf, readClosedRows } from "../../trace/reports/haiku-tier-report-program/closed-rows.ts";
import { firstHaikuStart, reportLines } from "../../trace/reports/haiku-tier-report-program/report-lines.ts";
import { measuresOf } from "../../trace/reports/haiku-tier-report-program/row-measures.ts";
import { stopRule } from "../../trace/reports/haiku-tier-report-program/stop-rule.ts";
import { median, MIN_RATE_ROWS, summarise } from "../../trace/reports/haiku-tier-report-program/summary.ts";
import { type TraceEvent } from "../../trace/store.ts";
import { repriceEvents } from "../../trace/store/spend/reprice.ts";
import { HAIKU_MODEL_ID, HAIKU_PROMPT_CEILING_TOKENS, HAIKU_TIER_LABEL } from "../../worker-profile.ts";
import { closedWorld,HOUR, T0 } from "./haiku-tier.test.support.ts";
import type { Fixture, FixtureGroup, FixtureTweak } from "./haiku-tier.types.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "haiku-tier-"));
after(() => { rmSync(SCRATCH, { recursive: true, force: true }); });

const TURN_TOKENS = { input: 1000, output: 100, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 };
const REPO = "a11ign/agent-org";

/**
 * What `gh issue list --json closedByPullRequestsReferences` returns for a pull request's repository: `{id, name, owner: {id, login}}`, with NO `nameWithOwner`.
 *
 * @param repository the repository as `login/name`
 */
const ghRepository = (repository: string) => { const [login, name] = repository.split("/", 2); return { id: "R_kgDOfixture", name, owner: { id: "O_kgDOfixture", login } }; };
const ghIssue = (row: Fixture) => ({ number: row.number, labels: [{ name: row.haiku ? HAIKU_TIER_LABEL : "ready" }], closedAt: new Date(row.closedAt).toISOString(),
  closedByPullRequestsReferences: [{ number: row.number, repository: ghRepository(REPO) }] });

/**
 * Every fixture row goes through `closedRowOf` on the shape `gh` really returns, so the whole suite reads a pull request's repository as the live report does.
 *
 * @param row the fixture row
 */
const closedRow = (row: Fixture) => closedRowOf(ghIssue(row));

/**
 * `count` rows of one tier, closed an hour apart from T0, taking `tweak` to differ from the baseline.
 *
 * @param given the tier the rows are in
 * @param given.haiku whether the rows are Haiku rows
 * @param count how many rows to make
 * @param tweak the changes a row makes to differ from the baseline, by its index
 */
function rows({ haiku }: FixtureGroup, count: number, tweak: FixtureTweak = () => ({})): Fixture[] {
  return Array.from({ length: count }, (_, i) => ({ number: (haiku ? 1000 : 2000) + i, haiku, closedAt: T0 + (i + 1) * HOUR, ...tweak(i) }));
}

function verdictsOf(all: Fixture[], now = T0 + 100 * HOUR) {
  const evts = repriceEvents(all.flatMap(events) as unknown as TraceEvent[]);
  const lines = reportLines({ closed: all.map(closedRow), events: evts, now });
  const measured = all.map((row) => measuresOf(closedRow(row), evts));
  const haiku: RowMeasures[] = measured.filter((m) => m.haiku);
  const other: RowMeasures[] = measured.filter((m) => !m.haiku);
  const verdicts = stopRule({ haiku, other, closedInWindow: haiku.length, started: firstHaikuStart(all.filter((r) => r.haiku).map(closedRow), evts), now });
  return { lines, tripped: verdicts.filter((v) => v.tripped === true).map((v) => v.id), unreadable: verdicts.filter((v) => v.tripped === null).map((v) => v.id) };
}

/**
 * One closed row and the store events it leaves: its turns (priced by model), compactions, and its pull request's reviews and merge.
 * A `bulk` row's extra turn is as large as a Haiku prompt may be, so it is dear on Sonnet and still cheap on Haiku; an `oversize` row's is one token past the ceiling.
 *
 * @param row the fixture row
 */
function events(row: Fixture) {
  const model = row.haiku ? HAIKU_MODEL_ID : "claude-sonnet-5-5";
  const turn = (i: number, tokens = TURN_TOKENS) =>
    ({ id: `t${row.number}-${i}`, kind: "turn", source: "transcript", at: T0 + row.number + i, session: `worker-${row.number}`, row: row.number, pr: null, repo: null, model, tokens });
  const big = (input: number) => turn(2, { input, output: 1, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 });
  const turns = [turn(0), turn(1), ...(row.oversize ? [big(HAIKU_PROMPT_CEILING_TOKENS + 1)] : []), ...(row.bulk ? [big(HAIKU_PROMPT_CEILING_TOKENS - 1000)] : [])];
  const compactions = Array.from({ length: row.compactions ?? 0 }, (_, i) => ({ id: `c${row.number}-${i}`, kind: "compaction", source: "transcript", at: T0 + i, session: `worker-${row.number}`, row: row.number, pr: null, repo: null }));
  const github = (kind: string, key: string, extra = {}) => ({ id: `gh:${REPO}#${row.number}:${kind}:${key}`, kind, source: "github", at: T0, session: "github", row: null, pr: row.number, repo: null, ...extra });
  const reviews = Array.from({ length: row.rejections ?? 0 }, (_, i) => github("reviewed", String(i), { state: "CHANGES_REQUESTED" }));
  return [...turns, ...compactions, ...reviews, ...(row.merged === false ? [] : [github("merged", "m")])];
}

const BASELINE = [...rows({ haiku: true }, MIN_RATE_ROWS), ...rows({ haiku: false }, MIN_RATE_ROWS)];

test("the baseline fixture (eight rows a side, nothing wrong) trips no condition and reads every one", () => {
  const got = verdictsOf(BASELINE);
  assert.deepEqual(got.tripped, []);
  assert.deepEqual(got.unreadable, []);
  assert.equal(median([3, 1, 2]), 2);
  assert.ok(got.lines.some((line) => /first-pass merge: 100% \(n=8\)/.test(line)));
});

test("each of (a) to (e) is tripped by a fixture that trips exactly that one", () => {
  const tweakHaiku = (tweak: FixtureTweak) => [...rows({ haiku: true }, MIN_RATE_ROWS, tweak), ...rows({ haiku: false }, MIN_RATE_ROWS)];
  assert.deepEqual(verdictsOf(tweakHaiku((i) => ({ rejections: i < 4 ? 1 : 0 }))).tripped, ["a"]);
  const fewHaiku = [...rows({ haiku: true }, 4, () => ({ rejections: 1 })), ...rows({ haiku: false }, 4)];
  assert.deepEqual(verdictsOf(fewHaiku).tripped, ["b"]);
  assert.deepEqual(verdictsOf(tweakHaiku((i) => ({ compactions: i === 0 ? 11 : 0 }))).tripped, ["c"]);
  assert.deepEqual(verdictsOf(tweakHaiku((i) => ({ oversize: i === 0 }))).tripped, ["c"]);
  assert.deepEqual(verdictsOf(tweakHaiku(() => ({ bulk: true }))).tripped, ["d"]);
  const few = [...rows({ haiku: true }, 3), ...rows({ haiku: false }, MIN_RATE_ROWS)];
  assert.deepEqual(verdictsOf(few).tripped, ["e"]);
});

test("controls on the controls: ten compactions is not past the line, and (e) waits for the window", () => {
  const ten = [...rows({ haiku: true }, MIN_RATE_ROWS, (i) => ({ compactions: i === 0 ? 10 : 0 })), ...rows({ haiku: false }, MIN_RATE_ROWS)];
  assert.deepEqual(verdictsOf(ten).tripped, []);
  const few = [...rows({ haiku: true }, 3), ...rows({ haiku: false }, MIN_RATE_ROWS)];
  const early = verdictsOf(few, T0 + 10 * HOUR);
  assert.deepEqual(early.tripped, [], "inside the 72 hours (e) decides nothing");
  assert.ok(early.unreadable.includes("e"));
});

test("a rate over fewer than eight rows says n=<k>, not a rate, and decides nothing", () => {
  const small = [...rows({ haiku: true }, 3), ...rows({ haiku: false }, 3)];
  const got = verdictsOf(small);
  assert.ok(got.lines.some((line) => /first-pass merge: n=3, not a rate/.test(line)), got.lines.join("\n"));
  assert.ok(got.unreadable.includes("a"));
  assert.ok(!got.tripped.includes("a"));
  const summary = summarise([]);
  assert.equal(summary.firstPassRate, null);
});

test("the report separates the tiers: Haiku rows in one block, the rest closed in the same window in another, and rows closed before the first worker are left out", () => {
  const before = { number: 3000, haiku: false, closedAt: T0 - HOUR };
  const lines = verdictsOf([...BASELINE, before]).lines;
  const otherBlock = lines.slice(lines.indexOf("other rows closed in the same window:"));
  assert.match(lines.join("\n"), /tier:haiku rows:\n {2}n=8 closed/);
  assert.match(otherBlock[1], /n=8 closed/, "the row closed before the window must not count");
  assert.equal(firstHaikuStart([], []), null);
});

const eventsOfRow = (row: Fixture) => repriceEvents(events(row) as unknown as TraceEvent[]);

test("a closing pull request's repo is built from owner.login and name, the shape gh returns, so its store events are found (agent-org#530)", () => {
  const row = closedRowOf(ghIssue({ number: 1000, haiku: true, closedAt: T0 + HOUR }));
  assert.deepEqual(row.pr, { repo: REPO, number: 1000 });
  assert.equal(row.haiku, true);
  assert.equal(measuresOf(row, eventsOfRow({ number: 1000, haiku: true, closedAt: T0 + HOUR })).merged, true);
  const bare = measuresOf({ ...row, pr: { repo: "agent-org", number: 1000 } }, eventsOfRow({ number: 1000, haiku: true, closedAt: T0 + HOUR }));
  assert.equal(bare.merged, false);
});

afterEach(() => forgetActivation());

const EARLY = 10;
/** Row #10 was opened long ago and closed five hours into the window; #20 was closed ten hours BEFORE it; 350 newer rows were all closed inside it. */
const GITHUB = [
  { number: EARLY, haiku: true, closedAt: T0 + 5 * HOUR },
  { number: 20, haiku: false, closedAt: T0 - 10 * HOUR },
  ...Array.from({ length: 350 }, (_, i) => ({ number: 5000 + i, haiku: false, closedAt: T0 + (i % 40) * HOUR })),
];

test("a row closed inside the window is read however long ago it was opened, one closed before it is not, and the report counts the one it read (agent-org#707)", () => {
  const { asked } = closedWorld(GITHUB);
  const rowsRead = readClosedRows(T0, T0 + 100 * HOUR);
  assert.ok(rowsRead.some((row) => row.number === EARLY), "#10 closed in the window must be read");
  assert.ok(rowsRead.every((row) => row.number !== 20), "a row closed before the window is not read");
  assert.equal(rowsRead.length, 351);
  assert.equal(rowsRead.find((row) => row.number === EARLY)?.haiku, true, "the row keeps the tier label it carries");
  assert.equal(asked().length, 1, "one read of the code host");
  assert.deepEqual([asked()[0].kind, asked()[0].states, asked()[0].orderBy, asked()[0].repo, asked()[0].since, asked()[0].maxPages],
    ["issues", ["CLOSED"], "UPDATED_AT", REPO_OF_TRACKER, new Date(T0).toISOString(), CLOSED_ROWS_LIMIT / 100]);
  const evts = repriceEvents(events({ number: EARLY, haiku: true, closedAt: T0 + 5 * HOUR }) as unknown as TraceEvent[]);
  const lines = reportLines({ closed: rowsRead, events: evts, now: T0 + 100 * HOUR });
  assert.match(lines[lines.indexOf(`${HAIKU_TIER_LABEL} rows:`) + 1], /n=1 closed /, "the Haiku row read is the report's one");
});

