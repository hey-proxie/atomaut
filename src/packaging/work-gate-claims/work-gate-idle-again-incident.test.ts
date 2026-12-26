// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no `gh`, `herdr` or `git` is run; the rows, pull requests, listing and clock are fixtures, and the only files written are a temporary directory's (agent-org#860)
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { claimStallTick } from "../../work-gate/claim-stall-tick.ts";
import type { IdleOrder, PrOptions, Scenario, ScratchBody } from "./work-gate-idle-again-incident.types.ts";
import { claimRecordComment } from "../../row-claim.ts";
import { CLAIMED_WORKER_STALLED } from "../../claims/claim-stall.ts";
import { STALL_INTERVAL_MS } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { FAILURE_LEDGER_FILE, parseFailureLedger } from "../../failures/failure-ledger.ts";
import { IDLE_CLAIMANT_MINUTES, STOPPED_CLAIMANT_MINUTES } from "../../claims/idle-claimant.ts";
import { ledgerLine } from "../../wake/session-endings.ts";
import { WORKER_STATE_DIR } from "../../agents/worker-state.ts";
import type { TrackerClaims } from "../../work-gate/claim-stall-tick/tracker-scopes.types.ts";

const MIN = 60_000;
const T0 = Date.parse("2026-10-11T09:00:00Z");
const stoppedMinutes = STOPPED_CLAIMANT_MINUTES;
const idleMinutes = IDLE_CLAIMANT_MINUTES;
const STANDING = [{ label: "ceo", status: "done" }, { label: "orchestrator", status: "done" }];
const SESSION = "worker-agent-org-476";
const noGit = { git: () => ({ status: 0, out: "" }), exists: () => false, mtime: () => null };

const claimedRow = (row: number, session: string) => ({ number: row, comments: [{
  body: claimRecordComment({ session, branch: `agent/x-${row}`, worktree: `../wt-${row}` }),
  createdAt: new Date(T0 - 20 * MIN).toISOString(), author: { login: "a11ign-ai-workers" } }] });
const rowOf = (number: number, session: string) => ({ number, title: `row ${number}`, body: "", blockedBy: { nodes: [] },
  labels: ["in-progress", `session:${session}`, "started"].map((name) => ({ name })) });
/**
 * An open pull request of the claim's branch; the gate reads a check run still in progress as a wait.
 * @param options the pull request's check state
 * @param options.pending true while the check run is still in progress
 */
const prOf = ({ pending = false }: PrOptions = {}) => ({ number: 9000 + 476, headRefName: "agent/x-476", reviewDecision: "REVIEW_REQUIRED", labels: [],
  statusCheckRollup: [pending
    ? { name: "gate", status: "IN_PROGRESS", startedAt: "2026-10-11T08:50:00Z", completedAt: "0001-01-01T00:00:00Z" }
    : { name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-11T08:50:00Z", completedAt: "2026-10-11T08:55:00Z" }] });

function withDirectory<T>(body: ScratchBody<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "idle-again-incident-"));
  try { return body(directory); } finally { rmSync(directory, { recursive: true, force: true }); }
}
const eventsOf = (directory: string) => {
  try { return parseFailureLedger(readFileSync(join(directory, FAILURE_LEDGER_FILE), "utf8")).filter((event) => event.classKey === CLAIMED_WORKER_STALLED); } catch { return []; }
};

/**
 * One holder, one tick a minute from 0 to `until`, the nudge memory surviving between ticks as the state file does. The nudge is DELIVERED `deliverAfter` minutes
 * after it was ordered (the wake ledger gets its line from that tick on). Returns the minute the nudge was ordered, the minute each ledger line first appeared
 * and the release orders seen. A state directory whose declarations cannot be read turns the declaration regime off, since absence is not proof, and a holder with a
 * pull request is then on the idle bound and not on the stopped one.
 * @param directory the temporary directory the failure ledger and the state file are written into
 * @param scenario the holder's row kind, open pull requests, status by minute, last minute and delivery delay
 */
function run(directory: string, scenario: Scenario) {
  const memory: Record<string, unknown> = {};
  if (scenario.regimeOff === true) writeFileSync(join(directory, WORKER_STATE_DIR), "a file where the directory should be");
  const keyed = scenario.keyed ?? true;
  const row = rowOf(476, SESSION);
  const comments = [claimedRow(476, SESSION)];
  const tracker: TrackerClaims = { key: "agent-org", repo: "a11ign/agent-org", rows: [row], claimedComments: comments };
  let nudgedMinute: number | null = null;
  let ledger = "";
  const appeared: number[] = [];
  const releases: number[] = [];
  function ordersAt(minute: number) {
    return claimStallTick({ rows: keyed ? [] : [row], claimedComments: keyed ? [] : comments, openPrs: scenario.prs ?? [], mergedPrs: null, io: noGit, repo: "/repo",
      now: T0 + minute * MIN, restartAt: null, agents: [...STANDING, { label: SESSION, status: (scenario.status ?? (() => "idle"))(minute) }], agentSessions: null, stateDir: directory,
      ledger: () => ledger, log: () => undefined, trackers: keyed ? [tracker] : [],
      // eslint-disable-next-line unicorn/prefer-structured-clone -- the read answers the state file's own JSON, which structuredClone would not give (undefined fields stay)
      read: () => JSON.parse(JSON.stringify(memory)), write: (_path: string, state: object) => { for (const k of Object.keys(memory)) delete memory[k]; Object.assign(memory, state); },
    } as never) as unknown as IdleOrder[];
  }
  function noteAppearances(minute: number) {
    const count = eventsOf(directory).length;
    while (appeared.length < count) appeared.push(minute);
  }
  function recordOrder(order: IdleOrder, minute: number) {
    if (order.release !== undefined) { releases.push(minute); return; }
    if (nudgedMinute !== null) return;
    nudgedMinute = minute;
    ledger = ledgerLine(T0 + (minute + (scenario.deliverAfter ?? 1)) * MIN, order.causeKey);
  }
  for (let minute = 0; minute <= scenario.until; minute++) {
    for (const order of ordersAt(minute)) recordOrder(order, minute);
    noteAppearances(minute);
  }
  return { nudgedMinute, appeared, releases, events: eventsOf(directory) };
}

test("the figures: the idle bound for a holder with a pull request is 30 minutes, the stopped holder's stays 10, and the release interval stays 120 (a11ign#4957 cause 3)", () => {
  assert.equal(idleMinutes, 30);
  assert.equal(stoppedMinutes, 10);
  assert.equal(STALL_INTERVAL_MS, 120 * MIN);
});

test("KEYED ROW, no PR: nudged at T, idle again one period after the nudge was DELIVERED, exactly one event; the release later adds none", () => withDirectory((directory) => {
  const result = run(directory, { until: 140 });
  assert.equal(result.nudgedMinute, stoppedMinutes, "the control: the nudge IS sent, at the stopped holder's figure");
  const delivered = stoppedMinutes + 1;
  assert.deepEqual(result.appeared, [delivered + stoppedMinutes], "one event, the tick one period after delivery and not a tick before");
  assert.deepEqual(result.events.map((event) => event.ref), [`${SESSION}/#476/${T0 + stoppedMinutes * MIN}`], "the ref is the one a release writes: <session>/#<row>/<nudgedAt>");
  assert.ok(result.releases.length > 0, "the control: the row IS released later (delivery + the 120-minute interval), so 'a release adds none' is tested and not vacuous");
  assert.equal(result.events.length, 1, "the release read two hours on is the same episode: the ledger's skip-if-present keeps it from counting twice");
}));

test("HOME ROW, no PR: the same, so the writer is not the second tracker's alone", () => withDirectory((directory) => {
  const result = run(directory, { keyed: false, until: 60 });
  assert.deepEqual(result.appeared, [stoppedMinutes + 1 + stoppedMinutes]);
}));

test("POSITIVE CONTROL: the same keyed row WITHOUT the second idle period writes none -- a holder that WORKED after the nudge starts the period over", () => withDirectory((directory) => {
  const worked = run(directory, { until: stoppedMinutes + 1 + stoppedMinutes + 5, status: (m) => (m > stoppedMinutes + 1 && m < stoppedMinutes + 1 + stoppedMinutes ? "working" : "idle") });
  assert.equal(worked.nudgedMinute, stoppedMinutes);
  assert.deepEqual(worked.appeared, [], "idle again for 5 minutes only: no incident yet");
  withDirectory((other) => {
    const idle = run(other, { until: stoppedMinutes + 1 + stoppedMinutes + 5 });
    assert.deepEqual(idle.appeared, [stoppedMinutes + 1 + stoppedMinutes], "the twin: the same fixture idle throughout writes its one event");
  });
}));

test("a nudge the holder was NEVER TOLD of is not 'idle again': no event until it is delivered, and the period runs from the delivery", () => withDirectory((directory) => {
  const late = run(directory, { until: stoppedMinutes + 30, deliverAfter: 20 });
  assert.equal(late.nudgedMinute, stoppedMinutes);
  assert.deepEqual(late.appeared, [stoppedMinutes + 20 + stoppedMinutes], "delivered 20 minutes after the order: the period runs from there");
  withDirectory((other) => {
    const never = run(other, { until: stoppedMinutes + 15, deliverAfter: 1000 });
    assert.deepEqual(never.appeared, [], "the twin: a delivery that has not happened inside the run writes nothing");
  });
}));

test("a holder with an open PR is never nudged, so no incident follows it, pending or not (agent-org#805); it is never released either", () => withDirectory((directory) => {
  const result = run(directory, { prs: [prOf()], until: stoppedMinutes + 1 + stoppedMinutes + 10 });
  assert.equal(result.nudgedMinute, null, "agent-org#805: an open PR of the holder's is never a nudge, whatever is declared or pending");
  assert.deepEqual(result.appeared, [], "so no nudge is delivered and no idle-again incident is written");
  assert.deepEqual(result.releases, [], "and it is not released");
  withDirectory((other) => {
    const waiting = run(other, { prs: [prOf({ pending: true })], until: stoppedMinutes + 1 + stoppedMinutes + 10 });
    assert.equal(waiting.nudgedMinute, null, "agent-org#805: the pending check changes nothing for an open PR");
    withDirectory((noPr) => {
      const twin = run(noPr, { until: stoppedMinutes + 1 + stoppedMinutes + 10 });
      assert.equal(twin.nudgedMinute, stoppedMinutes, "CONTROL: the holder with NO open PR IS nudged at `stoppedMinutes` under the regime, so the nulls above are not a holder nobody nudged");
      assert.deepEqual(twin.appeared, [stoppedMinutes + 1 + stoppedMinutes], "and the incident follows one period after the delivery");
    });
  });
}));

test("REGIME OFF: a holder with an open PR is never nudged (agent-org#805), on the 30-minute bound or not; with NO open PR it is nudged at 30 and an incident follows one period after delivery", () => withDirectory((directory) => {
  const result = run(directory, { prs: [prOf()], regimeOff: true, until: idleMinutes + 1 + idleMinutes + 10 });
  assert.equal(result.nudgedMinute, null, "agent-org#805: no nudge at the 30-minute bound or at 45 for an open PR of the holder's");
  assert.deepEqual(result.appeared, [], "so no incident");
  assert.deepEqual(result.releases, [], "never released (#2999)");
  withDirectory((other) => {
    const waiting = run(other, { prs: [prOf({ pending: true })], regimeOff: true, until: idleMinutes + 1 + idleMinutes + 10 });
    assert.equal(waiting.nudgedMinute, null, "the pending check changes nothing for an open PR: no nudge");
    assert.deepEqual(waiting.appeared, [], "and no incident");
    withDirectory((noPr) => {
      const twin = run(noPr, { regimeOff: true, until: idleMinutes + 1 + idleMinutes + 10 });
      assert.equal(twin.nudgedMinute, stoppedMinutes, "CONTROL: with NO open PR the holder IS nudged (on the stopped bound, which a holder with no PR has whatever the regime), so the nulls above are not a holder nobody nudged");
      assert.deepEqual(twin.appeared, [stoppedMinutes + 1 + stoppedMinutes], "and the incident follows one period after the delivery");
    });
  });
}));

test("a holder that is WORKING the whole time is not nudged and writes nothing", () => withDirectory((directory) => {
  const result = run(directory, { until: 60, status: () => "working" });
  assert.equal(result.nudgedMinute, null);
  assert.deepEqual(result.appeared, []);
}));
