// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the pull request reads are fakes, the door is a fake, the canary state is a throwaway file; nothing reaches GitHub, herdr or a pane
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";
import { FLAG_REGISTRY } from "../../flags/machinery-flag.ts";
import { CANARY_STATE_FILE } from "../../org-health/claim-and-tick-readings.ts";
import { DEFAULT_CANARY_OPTIONS, machineryCanaryTick, withMachineryFlag, type CanaryIo } from "../../org-health.ts";
import { MACHINERY_SIGNALS } from "../../org-health/hold-and-rerun-readings.ts";
import { STANDARD_MACHINERY_SIGNALS, emptyCanaryState, machineryFlagOn, parseCanaryState } from "../../org-health/fleet-build-readings.ts";
import { OUTSIDE, outsideVerdictBlock, postOutsideVerdicts, VERDICT_DELIVERY_FLAG, type DoorRun } from "../../review/review-trust.ts";
import { postOutsideVerdictsOf } from "../../wake/fyi-delivery-and-limits.ts";
import { conflictingIdleNow, conflictingIdlePrs, parseVerdictLedger, pullReadOf, reconcileLedgerNow, recordWrittenVerdicts, verdictUndeliveredNow, VERDICT_LEDGER_FILE, type PullRead } from "../../pulls/verdict-delivery.ts";
import type { PaneOptions } from "./verdict-delivery.test.types.ts";

const MINUTE = 60_000;
const T0 = Date.parse("2026-10-16T12:00:00Z");
const HEAD = "5b1615ab".repeat(5);
const SHORT_HEAD = HEAD.slice(0, 8);
const OTHER_HEAD = "c0ffee12".repeat(5);
const OPTIONS = { ...DEFAULT_CANARY_OPTIONS };

afterEach(() => forgetActivation());

/** The verdict block of pull request 1650 as the outside reviewer's pane holds it: a bulleted block that is not convinced. */
const readOutsidePane = () => pane(1650, { verdict: "not-convinced", bullet: true });

/**
 * A verdict block the way a reviewer writes it in its pane.
 *
 * @param pr the pull request number the verdict is for
 * @param options the verdict word, and the optional parts of the block
 * @param options.verdict the verdict word
 * @param options.bullet whether the first line carries the bullet Codex puts before the first line of its final message
 * @param options.body the body text that follows the verdict line
 */
function pane(pr: number, { verdict, bullet = false, body = "**Review body**" }: PaneOptions): string {
  return ["some review output", `${bullet ? "• " : ""}BEGIN REVIEW VERDICT #${pr} at ${HEAD}`, `verdict: ${verdict}`, body, `END REVIEW VERDICT #${pr}`].join("\n");
}

/**
 * A verdict comment on pull request 1651 at its short head, in the reviewer's own opener, which `verdictAtHead` reads.
 *
 * @param verdict the verdict words, as the reviewer wrote them
 */
function verdictComment(verdict: string) {
  return { body: `**Review of #1651 at \`${SHORT_HEAD}\`, by reviewer-1651: ${verdict}.**`, author: { login: "reviewer-1651" }, createdAt: "2026-10-16T12:00:00Z" };
}

test("#1649 (1) THE DROP: the strict reader rejects a bulleted block; the delivery reader reads it, and the body keeps its own bullet", () => {
  const block = pane(1615, { verdict: "convinced", bullet: true, body: "• a bullet in the body" });
  assert.equal(outsideVerdictBlock(block, 1615), null, "the strict reader is what dropped #1615's verdict");
  assert.deepEqual(outsideVerdictBlock(block, 1615, { bulleted: true }), { head: HEAD, verdict: "convinced", body: "• a bullet in the body" });
  assert.equal(outsideVerdictBlock(pane(1615, { verdict: "convinced" }), 1615, { bulleted: true })?.verdict, "convinced", "an unbulleted block reads the same");
});

test("#1649 (2) THE FLAG: OFF does not post a bulleted block; ON posts it once, through the door, as the reviewer", () => {
  const calls: string[][] = [];
  const door: DoorRun = (_file, arguments_) => { calls.push(arguments_); };
  const outside = [{ session: "reviewer-1650", pr: 1650 }];
  assert.deepEqual(postOutsideVerdicts({ outside, read: readOutsidePane, env: () => ({}), door: "door", run: door }), [], "the flag is OFF by default: the strict reader");
  assert.equal(calls.length, 0);
  const posted = postOutsideVerdicts({ outside, read: readOutsidePane, env: () => ({}), door: "door", run: door, delivery: true });
  assert.deepEqual(posted, [`posted the not-convinced verdict for #1650 at ${SHORT_HEAD} from outside reviewer reviewer-1650`]);
  assert.equal(calls.length, 1);
  assert.deepEqual(postOutsideVerdicts({ outside, read: readOutsidePane, env: () => ({}), door: "door", run: door, delivery: true }), [], "the same block in the scrollback is not posted again");
  assert.equal(calls.length, 1);
});

test("#1649 (3) THE RECORD: a written verdict keeps its first time, is undelivered while GitHub shows no verdict at its head, and leaves when delivered or done with", () => {
  const directory = temporaryDirectory("verdict-delivery-");
  const file = join(directory, VERDICT_LEDGER_FILE);
  const written = [{ session: "reviewer-1651", pr: 1651, head: HEAD, verdict: "convinced" as const }];
  assert.equal(recordWrittenVerdicts({ dir: directory, written, now: T0 }), null);
  assert.equal(recordWrittenVerdicts({ dir: directory, written, now: T0 + 5 * MINUTE }), null, "a verdict seen again is not written again");
  assert.equal(parseVerdictLedger(readFileSync(file, "utf8"))[`reviewer-1651@${HEAD}`]?.seenAt, T0, "the clock starts when it was first written");

  const open = (comments: any[] = []): PullRead => ({ open: true, head: HEAD, comments, reviews: [] });
  assert.deepEqual(reconcileLedgerNow({ dir: directory, pull: () => open() }), [T0], "no verdict at the head: undelivered, since its first time");
  assert.deepEqual(reconcileLedgerNow({ dir: directory, pull: () => open([verdictComment("not convinced")]) }), [T0], "a verdict of the other word is not delivery");
  assert.deepEqual(reconcileLedgerNow({ dir: directory, pull: () => open([verdictComment("convinced")]) }), [], "the verdict of the same word at the head is delivered");
  assert.deepEqual(parseVerdictLedger(readFileSync(file, "utf8")), {}, "a delivered verdict leaves the record");

  recordWrittenVerdicts({ dir: directory, written: [{ ...written[0], pr: 1652 }], now: T0 });
  assert.deepEqual(reconcileLedgerNow({ dir: directory, pull: () => ({ open: false, head: HEAD, comments: [], reviews: [] }) }), [], "a pull request no longer open is done with");
  assert.deepEqual(parseVerdictLedger(readFileSync(file, "utf8")), {});

  recordWrittenVerdicts({ dir: directory, written: [{ ...written[0], pr: 1653 }], now: T0 });
  assert.deepEqual(reconcileLedgerNow({ dir: directory, pull: () => open() }), [T0]);
  assert.equal(reconcileLedgerNow({ dir: directory, pull: () => null }), null, "a refused read says nothing: unread, not zero");
  assert.deepEqual(reconcileLedgerNow({ dir: directory, pull: () => ({ open: true, head: OTHER_HEAD, comments: [], reviews: [] }) }), [], "a head that moved on is done with");
});

test("#1649 (3) THE RECORD refuses a file that does not parse: THROWS, and the gate reads it as unread", () => {
  const directory = temporaryDirectory("verdict-ledger-bad-");
  writeFileSync(join(directory, VERDICT_LEDGER_FILE), "[]");
  assert.throws(() => parseVerdictLedger("[]"), /not an object of written verdicts/);
  assert.equal(reconcileLedgerNow({ dir: directory, pull: () => ({ open: true, head: HEAD, comments: [], reviews: [] }) }), null);
  writeFileSync(join(directory, VERDICT_LEDGER_FILE), "{ not json");
  assert.equal(reconcileLedgerNow({ dir: directory, pull: () => ({ open: true, head: HEAD, comments: [], reviews: [] }) }), null);
  assert.match(recordWrittenVerdicts({ dir: directory, written: [{ session: "reviewer-1654", pr: 1654, head: HEAD, verdict: "convinced" }], now: T0 }) ?? "", /verdict-written not recorded/);
});

test("#1649 (3) THE READ of a pull request answers its state, its head and its comments from the code host's pull request, and a pull request the code host cannot read is null", () => {
  const host = createFakeCodeHost();
  fakePull(host.rowsWorld, 1655, { headRefOid: HEAD, comments: ["a note"] });
  fakePull(host.rowsWorld, 1656, { headRefOid: OTHER_HEAD, merged: true });
  substituteCodeHost(host);
  const read = pullReadOf(() => { throw new Error("the run is the code host's to use, and the fake has no gh"); }, "a11ign/a11ign");
  assert.deepEqual(read(1655), { open: true, head: HEAD, comments: [{ body: "a note" }], reviews: [] });
  assert.deepEqual(read(1656), { open: false, head: OTHER_HEAD, comments: [], reviews: [] }, "a merged pull request is not open");
  assert.equal(read(1657), null, "a pull request the code host holds none of cannot be read, and the reconciliation does not read that as delivered");
});

test("#1649 (4) THE CONFLICT: a conflicting pull request whose owner is idle is named; a working owner, an unlisted owner, or a clean pull request is not", () => {
  const prs = [
    { number: 1, mergeStateStatus: "DIRTY" },
    { number: 2, mergeStateStatus: "DIRTY" },
    { number: 3, mergeable: "CONFLICTING" },
    { number: 4, mergeStateStatus: "CLEAN" },
    { number: 5, mergeStateStatus: "DIRTY" },
  ];
  const owners: Record<number, string | null> = { 1: "worker-idle", 2: "worker-busy", 3: "worker-done", 4: "worker-idle", 5: "worker-gone" };
  const ownerOf = (pr: any) => ({ session: owners[pr.number] });
  const agents = [{ label: "worker-idle", status: "idle" }, { label: "worker-busy", status: "working" }, { label: "worker-done", status: "done" }];
  assert.deepEqual(conflictingIdlePrs({ prs, agents, ownerOf }), [1, 3], "idle and done are both idle; working and unlisted are not counted");
  assert.equal(conflictingIdlePrs({ prs, agents: null, ownerOf }), null, "herdr not asked: unread, not none");
});

test("#1649 (5) THE SIGNALS: both are standard machinery signals, and the canary tick reads each as a count that starts its clock when first seen", () => {
  assert.ok(STANDARD_MACHINERY_SIGNALS.includes(MACHINERY_SIGNALS.VERDICT_WRITTEN_UNDELIVERED));
  assert.ok(STANDARD_MACHINERY_SIGNALS.includes(MACHINERY_SIGNALS.CONFLICTING_PR_WORKER_IDLE));
  assert.ok(FLAG_REGISTRY.includes(VERDICT_DELIVERY_FLAG), "the flag is one a module reads");

  let text: string | null = null;
  const logs: string[] = [];
  const io: CanaryIo = { read: () => text, write: (_path, next) => { text = next; }, fileIncident: () => "https://example.test/issue/1", log: (line) => { logs.push(line); } };
  const facts = (at: number, extra: Record<string, unknown>) => ({
    now: T0 + at * MINUTE,
    facts: { claimRefusals: [], unread: [], deferredWakes: 0, unarmed: [], releaseRuns: null, ...extra },
    dir: "/state", options: OPTIONS, io,
  });
  const last = () => parseCanaryState(text).samples.at(-1)!.values;

  machineryCanaryTick(facts(0, { verdictUndelivered: [T0 - 20 * MINUTE], conflictingIdle: [7] }) as any);
  assert.equal(last()[MACHINERY_SIGNALS.VERDICT_WRITTEN_UNDELIVERED], 1, "a verdict written twenty minutes ago is undelivered");
  assert.equal(last()[MACHINERY_SIGNALS.CONFLICTING_PR_WORKER_IDLE], 0, "the conflict's clock starts this tick");

  machineryCanaryTick(facts(10, { verdictUndelivered: [T0 - 4 * MINUTE], conflictingIdle: [7] }) as any);
  assert.equal(last()[MACHINERY_SIGNALS.VERDICT_WRITTEN_UNDELIVERED], 0, "one written four minutes ago has not stood fifteen");
  assert.equal(last()[MACHINERY_SIGNALS.CONFLICTING_PR_WORKER_IDLE], 0, "ten minutes is not fifteen");

  machineryCanaryTick(facts(20, { verdictUndelivered: [T0 - 4 * MINUTE], conflictingIdle: [7] }) as any);
  assert.equal(last()[MACHINERY_SIGNALS.CONFLICTING_PR_WORKER_IDLE], 1, "the same pull request idle fifteen minutes counts");

  machineryCanaryTick(facts(30, { verdictUndelivered: null, conflictingIdle: null }) as any);
  assert.equal(last()[MACHINERY_SIGNALS.VERDICT_WRITTEN_UNDELIVERED], null, "a refused record is unread, not zero");
  assert.equal(last()[MACHINERY_SIGNALS.CONFLICTING_PR_WORKER_IDLE], null, "a refused listing is unread, not zero");
  assert.equal(machineryFlagOn(parseCanaryState(text), VERDICT_DELIVERY_FLAG), false, "the flag is OFF by default");
  assert.deepEqual(logs, []);
});

/** The owner of every pull request in the flag-gate test: the idle worker. */
const idleOwnerOf = () => ({ session: "worker-idle" });

/**
 * The herdr calls of the wake test: a pane read answers with the bulleted block; any other call is a failure.
 * @param arguments_ the herdr command's arguments
 */
const herdrRun = (arguments_: string[]) => {
  if (arguments_.includes("read")) return pane(1654, { verdict: "convinced", bullet: true });
  throw new Error(`unexpected herdr call: ${arguments_.join(" ")}`);
};

/** A read that must never run: the test fails if the record is read while the flag is off. */
const readWhileOff = (): never => { throw new Error("read while OFF"); };

/**
 * Turns `reviews.verdictDelivery` ON in a state directory, as `machinery:flag` does.
 *
 * @param directory the state directory to switch the flag on in
 */
function switchDeliveryOn(directory: string): void {
  const state = withMachineryFlag(emptyCanaryState(), { name: VERDICT_DELIVERY_FLAG, on: true });
  writeFileSync(join(directory, CANARY_STATE_FILE), `${JSON.stringify(state, null, 1)}\n`);
}

test("#1649 (6) THE WAKE SIDE: with the flag OFF a tick records nothing and posts nothing; ON it records the bulleted verdict and posts it once", () => {
  const directory = temporaryDirectory("verdict-wake-");
  const registry = { "reviewer-1654": { spawnedAt: T0, trust: OUTSIDE } };
  const calls: string[][] = [];
  const door: DoorRun = (_file, arguments_) => { calls.push(arguments_); };
  assert.deepEqual(postOutsideVerdictsOf(registry, herdrRun, { doorRun: door, dir: directory }), [], "the flag is OFF: the strict reader posts nothing, and says nothing");
  assert.equal(calls.length, 0);
  assert.throws(() => readFileSync(join(directory, VERDICT_LEDGER_FILE), "utf8"), "the flag is OFF: no record is written");

  switchDeliveryOn(directory);
  assert.deepEqual(postOutsideVerdictsOf(registry, herdrRun, { doorRun: door, dir: directory }), [`posted the convinced verdict for #1654 at ${SHORT_HEAD} from outside reviewer reviewer-1654`]);
  assert.equal(calls.length, 1, "ON: the bulleted block is posted through the door");
  const ledger = parseVerdictLedger(readFileSync(join(directory, VERDICT_LEDGER_FILE), "utf8"));
  assert.deepEqual(Object.keys(ledger), [`reviewer-1654@${HEAD}`], "ON: the bulleted block is recorded");
  assert.equal(ledger[`reviewer-1654@${HEAD}`]?.verdict, "convinced");
  assert.equal(ledger[`reviewer-1654@${HEAD}`]?.pr, 1654);

  const quiet = temporaryDirectory("verdict-wake-quiet-");
  switchDeliveryOn(quiet);
  assert.deepEqual(postOutsideVerdictsOf(registry, () => "no verdict in this pane", { doorRun: door, dir: quiet }), []);
  assert.throws(() => readFileSync(join(quiet, VERDICT_LEDGER_FILE), "utf8"), "a pane with no block writes no record");
});

test("#1649 (7) THE FLAG GATE: with the flag OFF neither signal reads anything (the pull requests are never asked); ON, each answers from its read", () => {
  const directory = temporaryDirectory("verdict-gate-");
  const prs = [{ number: 3, mergeable: "CONFLICTING" }];
  const agents = [{ label: "worker-idle", status: "idle" }];
  assert.equal(verdictUndeliveredNow({ on: false, dir: directory, pull: readWhileOff }), null, "OFF: the record is not read");
  assert.equal(conflictingIdleNow({ on: false, prs, agents, ownerOf: idleOwnerOf }), null, "OFF: the pull requests are not counted");

  recordWrittenVerdicts({ dir: directory, written: [{ session: "reviewer-1654", pr: 1654, head: HEAD, verdict: "convinced" }], now: T0 });
  const openNoVerdict: PullRead = { open: true, head: HEAD, comments: [], reviews: [] };
  assert.deepEqual(verdictUndeliveredNow({ on: true, dir: directory, pull: () => openNoVerdict }), [T0], "ON: the undelivered verdict's first time");
  assert.deepEqual(conflictingIdleNow({ on: true, prs, agents, ownerOf: idleOwnerOf }), [3], "ON: the conflicting pull request with an idle owner");
});

test("#1649 (8) THE EDGE: neither signal trips at fourteen minutes, and both trip at fifteen", () => {
  let text: string | null = null;
  const io: CanaryIo = { read: () => text, write: (_path, next) => { text = next; }, fileIncident: () => "https://example.test/issue/1", log: () => {} };
  const tick = (at: number) => machineryCanaryTick({
    now: T0 + at * MINUTE,
    facts: { claimRefusals: [], unread: [], deferredWakes: 0, unarmed: [], releaseRuns: null, verdictUndelivered: [T0], conflictingIdle: [7] },
    dir: "/state", options: OPTIONS, io,
  } as any);
  const last = () => parseCanaryState(text).samples.at(-1)!.values;

  tick(0);
  tick(14);
  assert.equal(last()[MACHINERY_SIGNALS.VERDICT_WRITTEN_UNDELIVERED], 0, "a verdict fourteen minutes old has not tripped");
  assert.equal(last()[MACHINERY_SIGNALS.CONFLICTING_PR_WORKER_IDLE], 0, "a conflict fourteen minutes idle has not tripped");
  tick(15);
  assert.equal(last()[MACHINERY_SIGNALS.VERDICT_WRITTEN_UNDELIVERED], 1, "a verdict fifteen minutes old trips");
  assert.equal(last()[MACHINERY_SIGNALS.CONFLICTING_PR_WORKER_IDLE], 1, "a conflict fifteen minutes idle trips");
});
