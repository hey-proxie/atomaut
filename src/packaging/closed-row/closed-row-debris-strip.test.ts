// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every row read and write here is the fake code host's rows; `git`, `herdr` and `row-claim` are injected seams, and nothing imported reaches the real one
/**
 * Closed rows whose holder herdr no longer lists lose their claim labels, and the standing seats' days and the ten-minute grace that govern them (#3883, #3900, #745).
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { holdRepository, withRepositoryReads } from "../../plugins/fakes/reports/code-host-health.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import { stripClosedClaims } from "../../work-gate-program.ts";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { closedClaimLabelsWhenListed, closedClaimDebris } from "../../work-gate/causes/rows-claims-closed.ts";
import { labelsToStrip as labelsToStripOfLeaf, stripClaimLabelsVia } from "../../claims/claim-label-strip.ts";
import { labelsToStrip as labelsToStripOfCloser } from "../../close-rows-for-merged-pr.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import { noGh, org } from "./closed-row-ends-instance-fixture.ts";
import type { ClosedRow, HoldingOptions, StripRequest, StripTickInput, StripTickOptions } from "./closed-row-debris-strip.types.ts";

afterEach(() => forgetActivation());

const stale = (number: number, ...names: string[]) => ({ number, labels: names.map((name) => ({ name })) });
const DEBRIS = ["in-progress", "started", "session:worker-9", "was-ready", "answer:ceo"];

/** The home tracker's repository, and a second declared tracker's. */
const HOME = "a11ign/a11ign";
const OTHER = "a11ign/agent-org";

test("#3883 (1) a CLOSED row whose `session:` holder herdr does NOT list loses in-progress, started and session:*, and keeps was-ready and answer:*", () => {
  const { edits, stripped, world } = stripTick({ rows: [stale(3866, ...DEBRIS)], agents: org("worker-1") });
  assert.equal(edits.length, 1, "one edit for the row");
  assert.deepEqual([edits[0].repo, edits[0].number], [HOME, 3866], "of that row, in the repository it is in");
  assert.deepEqual(edits[0].labels, ["in-progress", "started", "session:worker-9"], "the close path's own list: `answer:*` is a live debt and `was-ready` a record");
  assert.deepEqual(world.rows.get(3866)!.labels, ["was-ready", "answer:ceo"], "and the row keeps what the strip left");
  assert.equal(stripped, 1);
});

test("#3883 (2) a closed row whose holder IS listed (in any status) is LEFT ALONE and NAMED on the log", () => {
  const agents = [...org(), { label: "worker-9", status: "blocked" }];
  const { edits, said, stripped, world } = stripTick({ rows: [stale(3000, "in-progress", "session:worker-9")], agents });
  assert.deepEqual([edits, stripped], [[], 0], "nothing edited");
  assert.deepEqual(world.rows.get(3000)!.labels, ["in-progress", "session:worker-9"], "and the row keeps its claim");
  assert.ok(said.some((line) => /#3000 keeps its claim labels: worker-9 is listed/.test(line)), `named: ${said.join("|")}`);
});

test("#3883 (3) both in ONE tick, and a row with `in-progress` but NO `session:` label has no holder to be listed: it is stripped", () => {
  const rows = [stale(1, "in-progress", "session:orchestrator"), stale(2, "in-progress", "session:worker-9"), stale(3, "in-progress", "started")];
  const { edits, stripped } = stripTick({ rows, agents: org() });
  assert.deepEqual(edits.map((edit) => edit.number), [2, 3], "the listed seat's row (#1) is untouched; the unlisted holder's and the holderless row go");
  assert.equal(stripped, 2);
  assert.deepEqual(closedClaimDebris(rows, org()).kept, [{ number: 1, holders: ["orchestrator"] }]);
});

const TICK = Date.parse("2026-10-07T12:00:00Z");
const closedAgo = (hours: number) => new Date(TICK - hours * 3600_000).toISOString();
const closed = (number: number, holder: string, closedAt: string | undefined) => ({ ...stale(number, "in-progress", "started", `session:${holder}`), closedAt });
const tick = (rows: ReturnType<typeof closed>[]) => stripTick({ rows, unread: [], agents: org("worker-3900") }, { nowMs: TICK });

/**
 * One tick's act over the code host holding what `asked` carries: the removals it made, what it said on its log, how many rows it reports stripped, and the world.
 * @param asked the tick's input: the closed rows read, the rows unread, and herdr's listing
 * @param options the tick's settings
 * @param options.nowMs the clock the tick reads, in milliseconds
 * @param options.refuse the row number whose removal GitHub refuses
 */
function stripTick(asked: Parameters<typeof stripClosedClaims>[0] | StripTickInput, { nowMs, refuse }: StripTickOptions = {}) {
  const said: string[] = [];
  const held = holdingClosedRows((asked?.rows ?? []) as ClosedRow[], { refuse });
  const stripped = stripClosedClaims(asked && { unread: [], ...asked } as never, { gh: noGh, say: (line) => { said.push(line); }, repo: HOME, nowMs });
  return { ...held, edits: held.edits(), said, stripped };
}

/**
 * The fake code host holding `rows` as CLOSED rows still carrying a claim (the home tracker's, or a second tracker's where `repo` is set: `holdRepository`, `trackers` naming those that hold none), WATCHED: `edits()`
 * are the label removals it was asked for, in order. With `aim`, its by-label read is answered from the tracker the read's `run` was AIMED at
 * (core aims a tracker's read by handing the operation a `run` that names the repository, which an operation over the world never calls): the test's `run` answers the repository it was aimed at, and the code host reads that tracker's rows.
 * @param rows the closed rows the fake holds, each with its number, labels and close time
 * @param options the fake's settings
 * @param options.refuse the row number whose label removal fails as GitHub fails it
 * @param options.trackers the other trackers that hold no rows
 * @param options.aim whether the by-label read follows the repository its `run` was aimed at
 */
function holdingClosedRows(rows: ClosedRow[], { refuse, trackers = [], aim = false }: HoldingOptions = {}) {
  const host = withRepositoryReads(createFakeCodeHost());
  const { rowsWorld: world } = host;
  world.repo = HOME;
  const made = (row: ClosedRow) => fakeRow(world, row.number, { state: "CLOSED", labels: row.labels.map((label) => (typeof label === "string" ? label : String(label.name))), closedAt: row.closedAt ?? null });
  const homeRows = rows.filter((candidate) => candidate.repo === undefined);
  for (const row of homeRows) world.rows.set(row.number, made(row));
  const repositories = new Set([...trackers, ...rows.flatMap((row) => (row.repo === undefined ? [] : [row.repo]))]);
  for (const repository of repositories) holdRepository(world, repository, { rows: rows.filter((row) => row.repo === repository).map(made) });
  if (refuse !== undefined) {
    const strip = host.rows!.removeLabelsFromRow;
    host.rows!.removeLabelsFromRow = (request) => { if (request.number === refuse) throw new Error("HTTP 502"); return strip(request); };
  }
  if (aim) {
    const read = host.rows!.readRowsByLabel;
    host.rows!.readRowsByLabel = (ask) => read({ ...ask, repo: ask.run(["fake-aim"]) });
  }
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  const requests = (op: string) => watched.calls.filter((call) => call.op === op).map((call) => call.request);
  return { world, requests, edits: (): StripRequest[] => requests("removeLabelsFromRow").map(({ repo, number, labels }) => ({ repo, number, labels })) };
}

test("#3900 (1) a standing seat's row closed 3 days ago is STRIPPED, said once as stripped and never as the keeps line", () => {
  const { edits, said, stripped } = tick([closed(3164, "ceo", closedAgo(72))]);
  assert.deepEqual(edits[0].labels, ["in-progress", "started", "session:ceo"]);
  assert.equal(stripped, 1);
  assert.ok(said.some((line) => /#3164 stripped/.test(line)), said.join("|"));
  assert.ok(said.every((line) => !/keeps its claim labels/.test(line)), "the repeating line is gone");
});

test("#3900 (2) the same seat's row closed 1 hour ago is KEPT and named", () => {
  const { edits, said, stripped } = tick([closed(3164, "ceo", closedAgo(1))]);
  assert.deepEqual([edits, stripped], [[], 0]);
  assert.ok(said.some((line) => /#3164 keeps its claim labels: ceo is listed/.test(line)), said.join("|"));
});

test("#3900 (3) a LISTED worker that is WORKING keeps a row closed 3 days ago: the standing seat's day does not apply to it", () => {
  const agents = [...org(), { label: "worker-3900", status: "working" }];
  const { edits, said, stripped } = stripTick({ rows: [closed(3900, "worker-3900", closedAgo(72))], unread: [], agents }, { nowMs: TICK });
  assert.deepEqual([edits, stripped], [[], 0]);
  assert.ok(said.some((line) => /#3900 keeps its claim labels: worker-3900 is listed/.test(line)), said.join("|"));
});

test("#3900 (4) a missing or unparseable `closedAt` is KEPT: fail toward not stripping a label", () => {
  const { edits, stripped } = tick([closed(1, "ceo", undefined), closed(2, "orchestrator", "not a date")]);
  assert.deepEqual([edits, stripped], [[], 0]);
});

const minutesAgo = (minutes: number) => new Date(TICK - minutes * 60_000).toISOString();
const at = (ms: number) => new Date(TICK - ms).toISOString();
const runNamingRepository = (_commandArguments: string[], repository = ""): string => repository;
/**
 * One tick over `rows`, with `worker-745` listed in `status` beside the standing panes.
 * @param rows the closed rows the tick reads
 * @param status herdr's status for the holder: `idle`, `working`, and so on
 */
const workerTick = (rows: ReturnType<typeof closed>[], status: string) => stripTick({ rows, unread: [], agents: [...org(), { label: "worker-745", status }] }, { nowMs: TICK });

test("#745 (1) POSITIVE CONTROL: a row closed 11 minutes ago, held by a LISTED IDLE worker-<n>, is stripped", () => {
  const { edits, stripped, said } = workerTick([closed(745, "worker-745", minutesAgo(11))], "idle");
  assert.equal(stripped, 1);
  assert.deepEqual(edits[0].labels, ["in-progress", "started", "session:worker-745"]);
  assert.ok(said.every((line) => !/keeps its claim labels/.test(line)), said.join("|"));
  const doneTick = workerTick([closed(745, "worker-745", minutesAgo(11))], "done");
  assert.equal(doneTick.stripped, 1, "a DONE pane is between turns as an idle one is");
});

test("#745 (2) NEGATIVE CONTROLS: the same row 2 minutes old is kept, and so is an 11-minute one whose pane is WORKING or BLOCKED", () => {
  for (const [at, status] of [[2, "idle"], [2, "done"], [11, "working"], [11, "blocked"], [300, "working"]] as const) assertKeptWhileListed(at, status);
});

function assertKeptWhileListed(at: number, status: string) {
  const { edits, stripped, said } = workerTick([closed(745, "worker-745", minutesAgo(at))], status);
  assert.deepEqual([edits, stripped], [[], 0], `${at} min, ${status}`);
  assert.ok(said.some((line) => /#745 keeps its claim labels: worker-745 is listed/.test(line)), said.join("|"));
}

test("#745 (3) the grace is ten minutes to the millisecond, and a missing, unparseable or FUTURE `closedAt` still holds", () => {
  const atTenMinutes = workerTick([closed(1, "worker-745", at(10 * 60_000))], "idle");
  assert.equal(atTenMinutes.stripped, 0, "exactly ten minutes is still inside");
  const pastTenMinutes = workerTick([closed(1, "worker-745", at(10 * 60_000 + 1000))], "idle");
  assert.equal(pastTenMinutes.stripped, 1);
  for (const closedAt of [undefined, "not a date", at(-60_000)]) assert.equal(workerTick([closed(1, "worker-745", closedAt)], "idle").stripped, 0, String(closedAt));
});

test("#745 (4) a status herdr gave that is neither idle nor done is not between turns: `unknown` and a missing status hold", () => {
  const unknownStatus = workerTick([closed(1, "worker-745", minutesAgo(60))], "unknown");
  assert.equal(unknownStatus.stripped, 0);
  const debris = closedClaimDebris([closed(1, "worker-745", minutesAgo(60))], [{ label: "worker-745" }], TICK);
  assert.deepEqual([debris.strip, debris.kept.map((k) => k.holders)], [[], [["worker-745"]]]);
});

test("#745 (5) a row holding BOTH a held pane and a released one keeps its labels; a standing seat's day is unchanged", () => {
  const row = { ...stale(9, "in-progress", "session:worker-745", "session:worker-746"), closedAt: minutesAgo(30) };
  const agents = [...org(), { label: "worker-745", status: "idle" }, { label: "worker-746", status: "working" }];
  assert.deepEqual(closedClaimDebris([row], agents, TICK).kept, [{ number: 9, holders: ["worker-746"] }]);
  const seatAtThirtyMinutes = workerTick([closed(3164, "ceo", minutesAgo(30))], "idle");
  assert.equal(seatAtThirtyMinutes.stripped, 0, "ceo, idle, 30 min: a seat's grace is a day");
  const seatAtTwentyFiveHours = workerTick([closed(3164, "ceo", closedAgo(25))], "idle");
  assert.equal(seatAtTwentyFiveHours.stripped, 1);
});

/** The listed agents of the two-tracker cases: `worker-745` and `worker-9`, idle, beside the standing panes. */
const BOTH_LISTED = [...org(), { label: "worker-745", status: "idle" }, { label: "worker-9", status: "idle" }];

test("#745 (6) the read asks EVERY declared tracker, aimed at it, and a second tracker's row is stripped IN THAT REPOSITORY", () => {
  const rows = [closed(4437, "worker-9", minutesAgo(1)), { ...closed(745, "worker-745", minutesAgo(11)), repo: OTHER }];
  const held = holdingClosedRows(rows, { aim: true });
  const aimed: (string | undefined)[] = [];
  const run = (_commandArguments: string[], repository?: string) => { aimed.push(repository); return repository ?? ""; };
  const got = closedClaimLabelsWhenListed(BOTH_LISTED, run, [undefined, OTHER])!;
  assert.deepEqual(aimed, [undefined, OTHER], "the home tracker unaimed, as ever; the other aimed");
  assert.deepEqual(got.unread, []);
  assert.deepEqual(got.rows?.map((r) => [r.number, r.repo]), [[4437, undefined], [745, OTHER]]);
  assert.equal(held.requests("readRowsByLabel").every((ask) => ask.state === "CLOSED" && ask.label === "in-progress"), true, "#5050: each is the closed claimed-label read of that tracker, not a search");
  const said: string[] = [];
  const stripped = stripClosedClaims(got, { gh: noGh, say: (line) => { said.push(line); }, repo: HOME, nowMs: TICK });
  assert.equal(stripped, 1);
  assert.deepEqual(held.edits(), [{ repo: OTHER, number: 745, labels: ["in-progress", "started", "session:worker-745"] }], "the strip names the repository it acts in");
  assert.deepEqual(held.world.foreignRows.get(`${OTHER}#745`)!.labels, [], "and the second tracker's row is the one that lost them");
  assert.deepEqual(held.world.rows.get(4437)!.labels, ["in-progress", "started", "session:worker-9"], "the home row is kept");
  assert.ok(said.some((line) => /closed #4437 keeps its claim labels: worker-9/.test(line)), "the home row's line is as it was");
  const otherRepositoryRow = { ...closed(5, "worker-9", minutesAgo(30)), repo: OTHER };
  assert.deepEqual(closedClaimDebris([otherRepositoryRow], [{ label: "worker-9", status: "idle" }], TICK).strip.map((s) => s.repo), [OTHER]);
});

test("#745 (7) a refused read stays null, never 'no debris': one tracker's refusal is named and the other's rows are still decided", () => {
  const agents = org("worker-745");
  const rows = [closed(745, "worker-9", minutesAgo(11))];
  const trackers = [undefined, OTHER];
  const everyRead = holdingClosedRows(rows, { aim: true, trackers: [OTHER] });
  everyRead.world.failures.set("readRowsByLabel", new Error("HTTP 502"));
  const all = closedClaimLabelsWhenListed(agents, runNamingRepository, trackers)!;
  assert.equal(all.rows, null, "every read refused: null, and not []");
  const said: string[] = [];
  assert.equal(stripClosedClaims(all, { gh: noGh, say: (line) => { said.push(line); } }), 0);
  assert.match(said.join("|"), /NOT read.*refused/);
  assert.deepEqual(everyRead.edits(), [], "and nothing is taken off a row");
  const oneRead = holdingClosedRows(rows, { aim: true, trackers: [OTHER] });
  oneRead.world.failures.set(`readRowsByLabel ${OTHER}`, new Error("HTTP 502"));
  const part = closedClaimLabelsWhenListed(agents, runNamingRepository, trackers)!;
  assert.deepEqual([part.rows?.length, part.unread.length], [1, 1], "the home tracker's row is read; the second tracker is named as unread");
  assert.deepEqual(part.unread, [OTHER]);
});

test("#3883 (4) NOT ASKED and UNREAD are said as such and strip NOTHING -- absence of a listing is not an unlisted holder", () => {
  const notAsked = stripTick(null);
  const unread = stripTick({ rows: null, unread: ["a11ign/a11ign"], agents: org() });
  for (const t of [notAsked, unread]) assert.deepEqual([t.edits, t.stripped], [[], 0]);
  assert.match(notAsked.said.join(','), /NOT read.*listing was missing or incomplete/);
  assert.match(unread.said.join(','), /NOT read.*refused/);
});

test("#3883 (5) a failed edit is said, counted as NOT stripped, and does not stop the next row", () => {
  const { stripped, said, edits, world } = stripTick({ rows: [stale(7, "in-progress"), stale(8, "in-progress")], unread: [], agents: org() }, { refuse: 7 });
  assert.equal(stripped, 1);
  assert.deepEqual(edits.map((edit) => edit.number), [7, 8], "the refused row was asked for, and the next row was asked for after it");
  assert.deepEqual([world.rows.get(7)!.labels, world.rows.get(8)!.labels], [["in-progress"], []]);
  assert.ok(said.some((line) => /#7 closed but COULD NOT STRIP in-progress -- HTTP 502/.test(line)));
  assert.ok(said.some((line) => /#8 stripped in-progress/.test(line)));
});

test("#3883 (6) the read: asked once, labels only, closed + in-progress, and ONLY with a COMPLETE listing (a partial listing reads every live holder as absent)", () => {
  const held = holdingClosedRows([stale(1, "in-progress")]);
  assert.equal(closedClaimLabelsWhenListed(null, noGh), null);
  assert.equal(closedClaimLabelsWhenListed([{ label: "worker-9", status: "idle" }], noGh), null, "neither standing pane listed");
  assert.equal(held.requests("readRowsByLabel").length, 0, "no call made for either");
  const asked = closedClaimLabelsWhenListed(org(), noGh, [undefined])!;
  assert.deepEqual(asked.rows?.map(({ number, labels }) => ({ number, labels })), [stale(1, "in-progress")], "the connection's `labels { nodes }` is back as the array the strip reads");
  assert.equal(held.requests("readRowsByLabel").length, 1);
  const [ask] = held.requests("readRowsByLabel");
  assert.deepEqual([ask.label, ask.state], ["in-progress", "CLOSED"]);
  assert.match(ask.select, /^number labels\(first:50\)\{nodes\{name\}\} closedAt$/, "number, labels and closedAt");
  assert.doesNotMatch(ask.select, /comments|body/, "no comments: the page is the debris and nothing else");
  held.world.failures.set("readRowsByLabel", new Error("502"));
  assert.deepEqual(closedClaimLabelsWhenListed(org(), noGh, [undefined])?.rows, null, "a refusal is null, never []");
});

test("#3883 (8) ONE COPY: the gate strips through the leaf, the close path re-exports it, and the gate does not import the close path", () => {
  assert.equal(labelsToStripOfCloser, labelsToStripOfLeaf);
  const said: string[] = [];
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = "r/r";
  world.rows.set(1, fakeRow(world, 1, { state: "CLOSED", labels: ["in-progress", "was-ready"] }));
  substituteCodeHost(host);
  assert.equal(stripClaimLabelsVia(1, ["answer:x", "was-ready"], { repo: "r/r", gh: () => { throw new Error("must not be called"); }, say: (line) => { said.push(line); } }), "nothing");
  assert.deepEqual(world.rows.get(1)?.labels, ["in-progress", "was-ready"], "nothing to strip asks the code host for nothing");
  assert.equal(stripClaimLabelsVia(1, ["in-progress"], { repo: "r/r", gh: () => "", say: (line) => { said.push(line); }, logPrefix: "SWEEP" }), "stripped");
  assert.match(said[0], /^SWEEP: #1 stripped in-progress\.$/);
  assert.deepEqual(world.rows.get(1)?.labels, ["was-ready"], "the claim label is off the row and the record of what it was stays");
  world.failures.set("removeLabelsFromRow", new Error("HTTP 502"));
  assert.equal(stripClaimLabelsVia(1, ["in-progress"], { repo: "r/r", gh: () => "", say: (line) => { said.push(line); }, logPrefix: "SWEEP" }), "failed", "a refused edit is reported, never thrown");
  assert.match(said[1], /^SWEEP: #1 closed but COULD NOT STRIP in-progress -- HTTP 502$/);
  const gate = workGateSource();
  assert.doesNotMatch(gate, /from "\.\/close-rows-for-merged-pr\.ts"/, "its import closure must stay loadable with no roles dir (#2174)");
  assert.match(gate, /import \{ stripClaimLabelsVia \} from "\.\.\/claims\/claim-label-strip\.ts"/);
  assert.match(gate, /const strippedClosedClaims = stripClosedClaims\(closedClaimLabels\)/, "and main acts on what the wave read");
});

test("#3883 (9) the read is counted in GH_READS", () => {
  assert.match(GH_READS.conditionalOnCompleteHerdrListing, /readClosedClaimLabelRows/);
  assert.match(GH_READS.conditionalOnCompleteHerdrListing, /api graphql repository\.issues\(labels: in-progress, states: CLOSED\)/, "#5050: a connection, not `issue list --label`, which `gh` sends as a search");
  assert.match(GH_READS.conditionalOnCompleteHerdrListing, /number,labels,closedAt/);
});
