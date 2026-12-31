/** HEY-635: a failed check on a pull request no ticket holds is rerun once for its head, and a head still red is a person's */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { createFakeCodeHost, type FakePull } from "../../plugins/fakes/code-host.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RedChecks, Sweeping } from "./red-gate.types.ts";
import { loadRerunTries, rerunTriesPath } from "./rerun-tries.ts";
import { syncTicketlessPulls } from "./sweep.ts";

const REPOSITORY = "hey-proxie/atomaut";
const HEAD = "83f345b0000000000000000000000000000000aa";
const NEXT_HEAD = "6932b790000000000000000000000000000000bb";
const at = (time: string): number => Date.parse(`2026-12-31T${time}Z`);
/** When `gate` failed on atomaut #3256. */
const FAILED_AT = at("05:15:40");
const MIN = 60_000;
const jobUrl = (job: number): string => `https://github.com/${REPOSITORY}/actions/runs/52906286929/job/${job}`;
const PAGE = "https://app.netlify.com/sites/x/deploys/1";

const GATE: Readonly<Record<string, string | null>> = { gate: jobUrl(1) };

/** The feedback of a pull request whose `checks` failed at `failedAt`, each at the address `addresses` gives it, a job's page unless said otherwise. */
const red = ({ failedAt = FAILED_AT, addresses = GATE }: RedChecks = {}) =>
  ({ failing: Object.keys(addresses), failures: Object.entries(addresses).map(([name, detailsUrl]) => ({ name, detailsUrl })), failedAt: failedAt === "untimed" ? null : failedAt });

/** A board whose #3256 is listed: its rerun has failed. */
async function listedBoard() {
  const run = board();
  await run.sweep();
  run.pull.feedback = red({ failedAt: FAILED_AT + 5 * MIN });
  await run.sweepAt(FAILED_AT + 6 * MIN);
  assert.equal(run.signals().length, 1);
  return run;
}

/** A board over the fake code host holding atomaut #3256 with a failed `gate`, `over` laid on the pull request, at a clock that starts 20 seconds after the failure. */
function board(over: Partial<FakePull> = {}) {
  const host = createFakeCodeHost();
  const { url } = host.seedPull(REPOSITORY, 3256, { head: HEAD, trust: "inside", settled: true, feedback: red(), ...over });
  const pull = host.pullAt(url) as FakePull;
  const clock = { now: FAILED_AT + 20_000 };
  const stateDirectory = temporaryDirectory("red-gate-");
  const entries: unknown[] = [];
  const contextOf = () => ({ settings: { stateDir: stateDirectory, filing: { dailyCap: 10 } }, source: {}, deps: {}, reviewer: {}, codeHost: host, store: { get: () => ({ entries }) }, now: () => clock.now }) as unknown as PoolContext;
  let context = contextOf();
  const sweep = (): Promise<void> => syncTicketlessPulls(context, async () => [REPOSITORY]);
  return {
    host, url, pull, clock, stateDir: stateDirectory, sweep,
    restart: () => { context = contextOf(); },
    reruns: () => host.checksAndClaims.reruns,
    signals: () => loadSignals(stateDirectory),
    reasons: () => loadSignals(stateDirectory).map(({ reason }) => reason),
    logged: () => ticketlessLines(sweep),
    sweepAt: async (now: number) => { clock.now = now; await sweep(); },
  };
}

/** The `ticketless:` lines the board log takes while `sweep` runs. */
async function ticketlessLines(sweep: Sweeping): Promise<string[]> {
  const lines = await boardLogOf(sweep);
  return lines.filter((line) => line.includes("ticketless:"));
}

const LEAD = "hey-proxie/atomaut #3256 (no ticket holds it): ";

test("HEY-635: #3256 replayed: gate fails, is rerun once, fails again, and is one item under needs you however many sweeps and restarts follow", async () => {
  const run = board();
  const first = await run.logged();
  assert.deepEqual(run.reruns(), [[jobUrl(1)]]);
  assert.match(first.join(""), /ticketless: hey-proxie\/atomaut #3256 at 83f345b: reran the failed jobs: gate/);
  assert.deepEqual(run.signals(), []);
  run.pull.feedback = {};
  await run.sweepAt(at("05:18:00"));
  run.pull.feedback = red({ failedAt: at("05:30:00") });
  run.clock.now = at("05:30:20");
  const listed = await run.logged();
  assert.deepEqual(run.signals(), [{
    kind: "ticketless-pull", key: null, target: run.url, since: at("05:30:00"), lane: "needs-you",
    reason: `${LEAD}is red at 83f345b: gate (a check failed after the board reran the failed jobs)`,
    act: `no board action: a person fixes ${run.url} and pushes, or calls rerun_checks(pull: "${run.url}")`,
  }]);
  assert.match(listed.join(""), /ticketless: listed: hey-proxie\/atomaut #3256 .*83f345b: gate/);
  const [item] = attentionItems({ asks: [], queue: { entries: [], paused: false, max: 3 }, health: null, signals: run.signals() }, run.clock.now);
  assert.equal(item.lane, "needs-you");
  for (const time of ["05:32:00", "05:40:00", "08:45:00"]) await run.sweepAt(at(time));
  run.restart();
  assert.deepEqual(await run.logged(), [], "a listing is said once, a restart included");
  assert.equal(run.reruns().length, 1);
  assert.equal(run.signals().length, 1);
});

test("HEY-635: the rerun is on record before the host is asked for it", async () => {
  const run = board();
  const seen: unknown[] = [];
  run.host.rerunFailedChecks = async () => { seen.push(loadRerunTries(run.stateDir)[run.url]?.red); return null; };
  await run.sweep();
  assert.deepEqual(seen, [{ at: FAILED_AT + 20_000, failedAt: FAILED_AT }]);
});

test("HEY-635: the failure the rerun answered is listed only once it is 8 minutes since the rerun and no run is going", async () => {
  const run = board();
  await run.sweep();
  const asked = run.clock.now;
  await run.sweepAt(asked + 8 * MIN - 1);
  assert.deepEqual(run.signals(), []);
  run.host.checksAndClaims.runsInProgress = true;
  await run.sweepAt(asked + 8 * MIN);
  assert.deepEqual(run.signals(), [], "the rerun is under way");
  run.host.checksAndClaims.runsInProgress = false;
  await run.sweep();
  assert.deepEqual(run.reasons(), [`${LEAD}is red at 83f345b: gate (the board asked for a rerun, and the check has not run again)`]);
  assert.equal(run.reruns().length, 1);
});

for (const [what, read] of [["answers that it could not", async () => null], ["throws", async () => { throw new Error("no answer"); }]] as const) {
  test(`HEY-635: after the rerun, a read of the runs that ${what} keeps what was last listed, and lists nothing new`, async () => {
    const run = board();
    await run.sweep();
    const working = run.host.runsInProgress.bind(run.host);
    run.host.runsInProgress = read;
    await run.sweepAt(run.clock.now + 8 * MIN);
    assert.deepEqual(run.signals(), [], "not known to have stopped");
    run.host.runsInProgress = working;
    await run.sweep();
    const listed = run.signals();
    assert.equal(listed.length, 1);
    run.host.runsInProgress = read;
    await run.sweep();
    assert.deepEqual(run.signals(), listed);
  });
}

test("HEY-635: a rerun the host refuses is listed at once with its reason, and not asked for again", async () => {
  const run = board();
  run.host.checksAndClaims.rerunRefusal = "run 52906286929 cannot be rerun";
  const lines = await run.logged();
  assert.match(lines.join(""), /83f345b: the code host would not rerun gate: run 52906286929 cannot be rerun/);
  const reason = `${LEAD}is red at 83f345b: gate (the code host would not rerun the failed jobs: run 52906286929 cannot be rerun)`;
  assert.deepEqual(run.reasons(), [reason]);
  run.host.checksAndClaims.rerunRefusal = null;
  await run.sweep();
  assert.deepEqual(run.reasons(), [reason]);
  assert.deepEqual(run.reruns(), []);
});

for (const [what, address] of [["a commit status with no address", null], ["another service's page", PAGE]] as const) {
  test(`HEY-635: a failed check with no job to rerun, ${what}, is listed at once`, async () => {
    const run = board({ feedback: red({ failedAt: "untimed", addresses: { netlify: address } }) });
    await run.sweep();
    assert.deepEqual(run.reasons(), [`${LEAD}is red at 83f345b: netlify (netlify has no job the board can rerun)`]);
    assert.equal(run.signals()[0].since, run.clock.now);
    assert.deepEqual(run.reruns(), []);
  });
}

test("HEY-635: beside a check with no job, the jobs there are still rerun, and the item is listed at once", async () => {
  const run = board({ feedback: red({ addresses: { gate: jobUrl(1), netlify: PAGE } }) });
  await run.sweep();
  assert.deepEqual(run.reruns(), [[jobUrl(1)]]);
  assert.deepEqual(run.reasons(), [`${LEAD}is red at 83f345b: gate, netlify (netlify has no job the board can rerun)`]);
});

test("HEY-635: a run still going holds the rerun, is listed once the failure is 8 minutes old, and the rerun is made when it has ended", async () => {
  const run = board();
  run.host.checksAndClaims.runsInProgress = true;
  await run.sweepAt(FAILED_AT + 7 * MIN);
  assert.deepEqual([run.reruns(), run.signals()], [[], []]);
  await run.sweepAt(FAILED_AT + 8 * MIN);
  assert.deepEqual(run.reruns(), []);
  assert.match(run.reasons().join("\n"), /gate \(a run of the failing checks' workflow is still going at hey-proxie\/atomaut #3256's head/);
  run.host.checksAndClaims.runsInProgress = false;
  const lines = await run.logged();
  assert.deepEqual(run.reruns(), [[jobUrl(1)]]);
  assert.deepEqual(run.signals(), []);
  assert.match(lines.join(""), /ticketless: listed no more: hey-proxie\/atomaut #3256 .*83f345b/);
});

test("HEY-635: the dependency bot's failed check is rerun by nobody here, and listed once it is 8 minutes old", async () => {
  const run = board({ view: { author: { login: "app/dependabot" } } });
  await run.sweepAt(FAILED_AT + 8 * MIN - 1);
  assert.deepEqual(run.signals(), []);
  await run.sweepAt(FAILED_AT + 8 * MIN);
  assert.deepEqual(run.reasons(), [`${LEAD}is red at 83f345b: gate (the dependency sweep owns its reruns)`]);
  run.pull.feedback = red({ failedAt: "untimed" });
  run.clock.now = FAILED_AT;
  await run.sweep();
  assert.equal(run.signals().length, 1, "a failure with no time is not waited on");
  assert.deepEqual(run.reruns(), []);
});

for (const [what, end] of [
  ["its checks pass", { feedback: {} }],
  ["a push moves its head", { head: NEXT_HEAD, feedback: {} }],
  ["it is merged", { state: "merged" }],
  ["it is closed", { state: "closed" }],
  ["it becomes a draft", { view: { isDraft: true } }],
] as const) {
  test(`HEY-635: the item ends when ${what}, and the log says so`, async () => {
    const run = await listedBoard();
    Object.assign(run.pull, end);
    const lines = await run.logged();
    assert.deepEqual(run.signals(), []);
    assert.match(lines.join(""), /ticketless: listed no more: .*#3256 .*is red at 83f345b: gate/);
  });
}

test("HEY-635: checks that pass after the rerun list nothing, however long ago it was asked for", async () => {
  const run = board();
  await run.sweep();
  run.pull.feedback = {};
  await run.sweepAt(FAILED_AT + 30 * MIN);
  assert.deepEqual(run.signals(), []);
});

test("HEY-635: an item whose reason changes is said again, and is not said to have ended", async () => {
  const run = board();
  run.host.checksAndClaims.rerunRefusal = "no";
  await run.sweepAt(FAILED_AT + 9 * MIN);
  writeFileSync(rerunTriesPath(run.stateDir), "{");
  const lines = await run.logged();
  assert.match(lines.join(""), /ticketless: listed: .*cannot read its record of reruns/);
  assert.doesNotMatch(lines.join(""), /listed no more/);
});

test("HEY-635: a new head gets its own one rerun", async () => {
  const run = await listedBoard();
  Object.assign(run.pull, { head: NEXT_HEAD, feedback: red({ failedAt: FAILED_AT + 10 * MIN, addresses: { gate: jobUrl(2) } }) });
  await run.sweep();
  await run.sweep();
  assert.deepEqual(run.reruns(), [[jobUrl(1)], [jobUrl(2)]]);
});

test("HEY-635: feedback read at another head than the review state takes no rerun", async () => {
  const run = board({ feedback: { ...red(), head: NEXT_HEAD } });
  await run.sweep();
  assert.deepEqual([run.reruns(), run.signals()], [[], []]);
});

for (const [what, over, listed] of [
  ["a draft", { view: { isDraft: true } }, []],
  ["an outside author's", { trust: "outside" }, []],
  ["one labelled hold:orchestrator", { view: { labels: ["hold:orchestrator"] } }, [`${LEAD}is red at 83f345b: gate`]],
] as const) {
  test(`HEY-635: ${what} is rerun by nobody, and listed as before: after 20 minutes, under watching`, async () => {
    const run = board(over as Partial<FakePull>);
    await run.sweepAt(FAILED_AT + 20 * MIN);
    assert.deepEqual(run.signals(), []);
    await run.sweepAt(FAILED_AT + 21 * MIN);
    assert.deepEqual(run.reasons(), listed);
    assert.deepEqual(run.signals().map(({ lane }) => lane), listed.map(() => undefined));
    assert.deepEqual(run.reruns(), []);
  });
}

test("HEY-635: changes requested beside the red check are named in the same item, with both acts", async () => {
  const run = board({ reviews: [{ author: "reviewer", state: "CHANGES_REQUESTED", commit: HEAD, at: FAILED_AT }], feedback: red({ addresses: { netlify: PAGE } }) });
  await run.sweep();
  assert.match(run.reasons().join("\n"), /changes requested by reviewer at 83f345b; is red at 83f345b: netlify/);
  assert.match(run.signals()[0].act, /calls rerun_checks\(.*\); and .*a person answers the review/);
});

test("HEY-635: a record of reruns that cannot be read reruns nothing and lists the red pull request at once", async () => {
  const run = board();
  writeFileSync(rerunTriesPath(run.stateDir), "{");
  await run.sweep();
  assert.deepEqual(run.reruns(), []);
  assert.deepEqual(run.reasons(), [`${LEAD}is red at 83f345b: gate (the board cannot read its record of reruns, so it reruns nothing)`]);
});

test("HEY-635: a record whose rerun of the failed checks is not one is refused, never read as none", () => {
  const stateDirectory = temporaryDirectory("red-gate-");
  const entry = { head: HEAD, taken: 0, refused: 0, stopped: false };
  for (const bad of [{ at: "1", failedAt: 1 }, { at: 1 }, { at: 1, failedAt: 1, refused: 2 }]) {
    writeFileSync(rerunTriesPath(stateDirectory), JSON.stringify({ url: { ...entry, red: bad } }));
    assert.throws(() => loadRerunTries(stateDirectory), /is not a record/, JSON.stringify(bad));
  }
});
