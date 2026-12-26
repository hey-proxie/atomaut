// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `machineryCanaryNow` is handed `run`/`git`/`io` seams; the state directory is a throwaway one; nothing reaches GitHub, git or herdr
/**
 * a11ign#5100: A MACHINERY CHANGE SHIPS BEHIND A FLAG THE GATE WATCHES FOR AN HOUR, AND EVERY SUPPRESSION FAILS OPEN IN FIFTEEN MINUTES.
 *
 * THE DEFECT, 2026-10-11: four of the day's regressions were fixes to the org's own machinery that were green in tests and broken live, and found by the chairman rather than by a signal.
 * The tests, each reached from the call the gate makes and not from a helper:
 *   (1) a flagged change whose canary hour doubles `claims-refused` is reverted: the flag off, an incident carrying BOTH readings, an order to `ceo`;
 *   (2) a clean canary leaves the flag on and ends PASSED, and a signal the tick could not read is UNKNOWN, never clean;
 *   (3) a held order older than 15 minutes is delivered to its holder with the reason and the original order, unless a claimed row is working it;
 * What `pr:open` refuses is in `machinery-canary-declaration.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { ACCOUNT_LIMIT_FILE, ACCOUNT_LIMIT_FLAG } from "../../accounts/account-limit.ts";
import { CANARY_STATE_FILE } from "../../org-health/claim-and-tick-readings.ts";
import { DEFAULT_CANARY_OPTIONS, expireSuppressions, machineryCanaryTick, parseCanaryOptions, withMachineryFlag, type CanaryFacts, type CanaryIo, type Suppression } from "../../org-health.ts";
import { MACHINERY_SIGNALS } from "../../org-health/hold-and-rerun-readings.ts";
import { UNSOURCED_MACHINERY_SIGNALS, machineryFlagOn, parseCanaryState, emptyCanaryState } from "../../org-health/fleet-build-readings.ts";
import { cannotAskExit, tickLanes } from "../../work-gate-program.ts";
import { deferredWakeCount, incidentSuppressions, machineryCanaryNow } from "../../work-gate/causes/org-health-github-incident.ts";
import { EXIT } from "../../work-gate/reads/read-memo-and-exit.ts";
import { pacedUnread } from "../../work-gate/pacing.ts";
import { workGateSource } from "../../lib/source-reading/work-gate-source.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { FactsOverrides, FiledIncident, MemoryIoOptions, SampledLanes, WakesHeldSetup, WakesHeldTick } from "./machinery-canary.types.ts";

const MINUTE = 60_000;
const T0 = Date.parse("2026-10-11T12:00:00Z");
const FLAG = "claim-offer-order";
const OPTIONS = { ...DEFAULT_CANARY_OPTIONS };
const run = () => "";

/**
 * A tick's facts: `refusals` claim refusals at the given times (ms), every other signal read as `0`/none unless overridden.
 * @param over the facts set over the defaults, with `refusalsAt` the times (ms) of the claim refusals
 */
const facts = (over: FactsOverrides = {}): CanaryFacts => ({
  claimRefusals: (over.refusalsAt ?? []).map((at) => ({ at, reason: "B4: the row's Region is held by another claim" })),
  unread: [], deferredWakes: 0, unarmed: [], releaseRuns: { runs: [] } as any, ...over,
});

/**
 * One tick `minutes` after T0 that honours the held or shelved suppressions given.
 * @param options the memory, the minute, the facts and the suppressions of the tick
 * @param options.h the memory the tick writes to, from `memoryIo`
 * @param options.minutes the minutes after T0 the tick runs at
 * @param options.f the facts the tick reads
 * @param options.suppressed the held or shelved suppressions the tick honours
 */
const tickSuppressedAt = ({ h, minutes, f, suppressed }: { h: ReturnType<typeof memoryIo>; minutes: number; f: CanaryFacts; suppressed: Suppression[] }) =>
  machineryCanaryTick({ now: T0 + minutes * MINUTE, facts: f, suppressed, dir: "/state", options: OPTIONS, io: h.io });

/**
 * One tick `minutes` after T0.
 * @param h the memory the tick writes to, from `memoryIo`
 * @param minutes the minutes after T0 the tick runs at
 * @param f the facts the tick reads
 */
const tickAt = (h: ReturnType<typeof memoryIo>, minutes: number, f: CanaryFacts) => tickSuppressedAt({ h, minutes, f, suppressed: [] });

/**
 * Adds four refusals at `minute` - 5 to `after`, then runs the tick at `minute` on them.
 * @param options the memory, the refusals so far and the minute of the tick
 * @param options.memory the memory the tick writes to, from `memoryIo`
 * @param options.after the refusal times so far, extended in place
 * @param options.minute the minutes after T0 the tick runs at
 */
function tickAfterRefusals({ memory, after, minute }: { memory: ReturnType<typeof memoryIo>; after: number[]; minute: number }) {
  for (let i = 0; i < 4; i += 1) after.push(T0 + (minute - 5) * MINUTE);
  return tickAt(memory, minute, facts({ refusalsAt: [...after] }));
}

/**
 * Asserts that a mistyped `machineryCanary` option is a problem and leaves the defaults standing.
 * @param bad the mistyped option object
 */
function assertMistypedOptionRefused(bad: object): void {
  const read = parseCanaryOptions(JSON.stringify({ machineryCanary: bad }));
  assert.notEqual(read.problem, null, JSON.stringify(bad));
  assert.deepEqual(read.options, DEFAULT_CANARY_OPTIONS, "the defaults stand");
}

const NO_STATE: string | null = null;

/**
 * The IO of a tick on a state held in memory; `filed` collects incidents, `logs` what it said.
 * @param options the state text the store starts with, and the optional settings of the incident filer
 * @param options.initial the state text the store starts with, or left out for none
 * @param options.refuseIncident true makes filing an incident fail, as a refused request does
 */
function memoryIo({ initial, refuseIncident = false }: MemoryIoOptions = {}) {
  const store = { text: initial ?? NO_STATE };
  const filed: FiledIncident[] = [];
  const logs: string[] = [];
  const io: CanaryIo = {
    read: () => store.text,
    write: (_path, text) => { store.text = text; },
    fileIncident: (title, body) => {
      if (refuseIncident) throw new Error("gh: HTTP 502");
      filed.push({ title, body });
      return `https://github.com/a11ign/a11ign/issues/${9000 + filed.length}`;
    },
    log: (line) => { logs.push(line); },
  };
  const setFlag = (flag: Parameters<typeof withMachineryFlag>[1]) => { store.text = JSON.stringify(withMachineryFlag(parseCanaryState(store.text), flag)); };
  return { io, store, filed, logs, state: () => parseCanaryState(store.text), setFlag };
}

/** The hour before the flag: a tick every 10 minutes from -60 to 0 with one refusal each, then the flag is turned on, and its first tick starts the hour. */
function withHourBefore() {
  const memory = memoryIo();
  const refusals: number[] = [];
  for (let minute = -60; minute <= -10; minute += 10) {
    refusals.push(T0 + (minute + 5) * MINUTE);
    tickAt(memory, minute + 10, facts({ refusalsAt: [...refusals] }));
  }
  memory.setFlag({ name: FLAG, on: true, signals: [MACHINERY_SIGNALS.CLAIMS_REFUSED, MACHINERY_SIGNALS.BLIND_TICKS] });
  tickAt(memory, 0, facts({ refusalsAt: [...refusals] }));
  return { memory, refusals };
}

test("#5100 (1) DOUBLED CLAIMS REFUSED: a flagged change whose hour doubles `claims-refused` is turned OFF, with an incident carrying both readings and an order to ceo", () => {
  const { memory, refusals } = withHourBefore();
  assert.equal(memory.state().flags[FLAG].verdict, "watching");
  assert.equal(machineryFlagOn(memory.state(), FLAG), true, "the hour has begun with the flag on");

  const after = [...refusals];
  let orders: Record<string, any>[] = [];
  for (let minute = 10; minute <= 40; minute += 10) {
    orders = tickAfterRefusals({ memory, after, minute });
    if (!machineryFlagOn(memory.state(), FLAG)) break;
  }

  const record = memory.state().flags[FLAG];
  assert.equal(record.on, false, "THE FLAG IS OFF: the machinery reads as it did before the change");
  assert.equal(record.verdict, "reverted");
  assert.equal(memory.filed.length, 1, "ONE incident, not one a tick");
  assert.match(memory.filed[0].body, /claims-refused/);
  assert.match(memory.filed[0].body, /6 in the hour before/, "the reading BEFORE is in the incident");
  assert.match(memory.filed[0].body, /since \(\d+ min\)/, "and the reading AFTER");
  const order = orders.find((candidate) => candidate.cause === "org-health" && candidate.subject === "machinery-canary");
  assert.ok(order, "ceo is woken");
  assert.equal(order.session, "ceo");
  assert.match(order.prompt, /9001/, "the order names the incident");
  assert.match(order.prompt, /claims-refused/);
  assert.ok(record.decidedAt !== null && record.decidedAt - (record.onAt as number) < 60 * MINUTE, "the revert did not wait for the hour: counts only grow");
});

test("#5100 (1b) A REFUSED INCIDENT FILING IS RETRIED NEXT TICK and the order says so; the flag is off either way", () => {
  const { memory, refusals } = withHourBefore();
  const flood = [...refusals, ...Array.from({ length: 12 }, () => T0 + 5 * MINUTE)];
  const refusing = memoryIo({ initial: memory.store.text ?? undefined, refuseIncident: true });
  const first = machineryCanaryTick({ now: T0 + 10 * MINUTE, facts: facts({ refusalsAt: flood }), dir: "/state", options: OPTIONS, io: refusing.io });
  assert.equal(refusing.state().flags[FLAG].on, false);
  assert.equal(refusing.state().flags[FLAG].incident, "unfiled");
  assert.match(first.find((order) => order.cause === "org-health" && order.subject === "machinery-canary")?.prompt, /could not be filed this tick and is retried/);
  assert.match(refusing.logs.join(""), /could not file the incident/);

  const second = machineryCanaryTick({ now: T0 + 20 * MINUTE, facts: facts({ refusalsAt: flood }), dir: "/state", options: OPTIONS, io: memory.io });
  assert.equal(second.some((order) => order.cause === "org-health" && order.subject === "machinery-canary"), true);
});

test("#5100 (2) A CLEAN CANARY LEAVES THE FLAG ON: a steady hour is PASSED, and nothing is filed", () => {
  const { memory, refusals } = withHourBefore();
  const after = [...refusals];
  let last: Record<string, any>[] = [];
  for (let minute = 10; minute <= 60; minute += 10) {
    after.push(T0 + (minute - 5) * MINUTE);
    last = tickAt(memory, minute, facts({ refusalsAt: [...after] }));
  }
  const record = memory.state().flags[FLAG];
  assert.equal(record.on, true, "THE FLAG STAYS ON");
  assert.equal(record.verdict, "passed");
  assert.deepEqual(memory.filed, [], "no incident");
  assert.deepEqual(last.filter((order) => order.cause === "org-health" && order.subject === "machinery-canary"), [], "and no order to ceo");
});

test("#5100 (2b) A SIGNAL THE TICK COULD NOT READ IS UNKNOWN, NOT CLEAN: a flag that names only an unsourced signal is not PASSED on it", () => {
  assert.deepEqual([...UNSOURCED_MACHINERY_SIGNALS].toSorted(compareCodeUnits), [MACHINERY_SIGNALS.INCIDENTS_NOT_REAL, MACHINERY_SIGNALS.RATE_LIMIT_REFUSALS].toSorted(compareCodeUnits));
  const memory = memoryIo();
  for (let minute = -60; minute <= 0; minute += 10) tickAt(memory, minute, facts());
  memory.setFlag({ name: "unsourced", on: true, signals: [MACHINERY_SIGNALS.RATE_LIMIT_REFUSALS] });
  for (let minute = 0; minute <= 60; minute += 10) tickAt(memory, minute, facts());
  const record = memory.state().flags.unsourced;
  assert.equal(record.readings[0].status, "unknown", "no source reads it, so it is neither clean nor degraded");
  assert.equal(record.on, true, "and an unknown reading does not turn a flag off");
});

test("#5100 (2c) A BASELINE FROM TEN MINUTES IS NOT A BASELINE: a flag turned on at the gate's first tick is UNKNOWN, and a burst after it is not read against nothing", () => {
  const memory = memoryIo();
  memory.store.text = JSON.stringify(withMachineryFlag(emptyCanaryState(), { name: FLAG, on: true, signals: [MACHINERY_SIGNALS.CLAIMS_REFUSED] }));
  tickAt(memory, 0, facts());
  tickAt(memory, 10, facts({ refusalsAt: Array.from({ length: 20 }, () => T0 + 5 * MINUTE) }));
  const reading = memory.state().flags[FLAG].readings[0];
  assert.equal(memory.state().samples.length, 2);
  assert.ok(reading.status === "unknown" || reading.status === "degraded", `a reading is never silently clean without a baseline: ${reading.status}`);
});

/** A canary state whose only flag is the account-limit one, on with no signals: where the account-pause tests start. */
const accountLimitStateText = (): string => JSON.stringify(withMachineryFlag(emptyCanaryState(), { name: ACCOUNT_LIMIT_FLAG, on: true, signals: [] }));

/** a11ign#5497: the gate's account record, held until `until` (ms), as `pausedNow` reads it from `directory`. */
const writePause = (directory: string, until: number) =>
  writeFileSync(join(directory, ACCOUNT_LIMIT_FILE), JSON.stringify({ [homedir()]: { limitedUntil: until, seenOn: "2026-10-15", text: "usage limit reached" } }));

/**
 * a11ign#5497: `wakes-held` on a flag turned on at T0. The account pause is recorded over the hour before it (`pausedBefore`), so every tick there is HELD; then the flag is on and
 * `wakes-held` reads 23 in its first ten minutes, which is the surge the first hour after a pause read as a regression.
 */
function wakesHeldCanary({ pausedBefore }: WakesHeldSetup) {
  const directory = temporaryDirectory("machinery-canary-");
  const memory = memoryIo({ initial: accountLimitStateText() });
  if (pausedBefore) writePause(directory, T0 - 5 * MINUTE);
  const tickWith = (minute: number, deferredWakes: number) => machineryCanaryTick({ now: T0 + minute * MINUTE, facts: facts({ deferredWakes }), dir: directory, options: OPTIONS, io: memory.io });
  watchWakesHeld(memory, tickWith);
  tickWith(10, 23);
  for (let minute = 20; minute <= 60 && machineryFlagOn(memory.state(), FLAG); minute += 10) tickWith(minute, 0);
  return memory;
}

/**
 * Ticks the quiet hour before T0, then turns the `wakes-held` reading on in the flag and takes the tick that starts the hour.
 * @param memory the state and io the ticks write to
 * @param tickWith runs one tick at a minute, given that tick's deferred-wake count
 */
function watchWakesHeld(memory: ReturnType<typeof memoryIo>, tickWith: WakesHeldTick) {
  for (let minute = -60; minute <= -10; minute += 10) tickWith(minute, 0);
  memory.setFlag({ name: FLAG, on: true, signals: [MACHINERY_SIGNALS.WAKES_HELD] });
  tickWith(0, 0);
}

test("#5497 (1) A HELD HOUR IS NO BASELINE: the first hour after an account pause does not revert a flag on a steady stock; it reads UNKNOWN and stays ON, and is not PASSED", () => {
  const memory = wakesHeldCanary({ pausedBefore: true });
  const record = memory.state().flags[FLAG];
  assert.equal(record.readings[0].status, "unknown", "the hour before was a pause: not a baseline");
  assert.match(record.readings[0].detail, /not a baseline: the account pause held Claude work/);
  assert.equal(record.on, true, "THE FLAG STAYS ON");
  assert.equal(record.verdict, "watching", "an hour with nothing read is not PASSED either");
  assert.deepEqual(memory.filed, [], "no incident");
});

test("#5497 (1b) THE SAME NUMBERS WITH NO PAUSE ARE DEGRADED: a flag on a stock after a quiet hour is reverted (the positive control)", () => {
  const memory = wakesHeldCanary({ pausedBefore: false });
  const record = memory.state().flags[FLAG];
  assert.equal(record.readings[0].status, "degraded");
  assert.equal(record.on, false, "THE FLAG IS OFF");
  assert.equal(record.verdict, "reverted");
});

test("#5497 (1c) A PAUSE THAT BEGINS INSIDE THE HOUR AFTER THE FLAG IS ON IS READ: only the hour BEFORE is held, so the pause that starts after the switch is not unknown", () => {
  const directory = temporaryDirectory("machinery-canary-");
  const memory = memoryIo({ initial: accountLimitStateText() });
  const tickWith = (minute: number, deferredWakes: number) => machineryCanaryTick({ now: T0 + minute * MINUTE, facts: facts({ deferredWakes }), dir: directory, options: OPTIONS, io: memory.io });
  watchWakesHeld(memory, tickWith);
  tickWith(10, 0);
  writePause(directory, T0 + 60 * MINUTE);
  tickWith(20, 23);
  const record = memory.state().flags[FLAG];
  assert.equal(record.readings[0].status, "degraded", "the before-hour was quiet and unheld, so it is a baseline");
  assert.equal(record.on, false);
  assert.equal(record.verdict, "reverted");
});

test("#5497 (1d) AN UNREADABLE ACCOUNT RECORD HOLDS THE HOUR, the gate's fail-closed rule: a sample taken while the file cannot be read is held, and a flag OFF holds nothing", () => {
  const directory = temporaryDirectory("machinery-canary-");
  writeFileSync(join(directory, ACCOUNT_LIMIT_FILE), "{not json");
  const memory = memoryIo({ initial: accountLimitStateText() });
  machineryCanaryTick({ now: T0, facts: facts(), dir: directory, options: OPTIONS, io: memory.io });
  assert.equal(memory.state().samples.at(-1)?.held, true, "flag on, the record cannot be read: held");
  const off = memoryIo({ initial: JSON.stringify(emptyCanaryState()) });
  machineryCanaryTick({ now: T0, facts: facts(), dir: directory, options: OPTIONS, io: off.io });
  assert.deepEqual(off.state().samples.filter((sample) => sample.held), [], "flag off: no sample is held, whatever the file says");
});

test("#5100 (3) A HELD ORDER OLDER THAN 15 MINUTES IS DELIVERED, with the reason and the original order", () => {
  const original = { session: "worker-4401", cause: "pr-checks-failing", subject: "pr-4401", discriminator: "red", causeKey: "worker-4401/pr-checks-failing/pr-4401", prompt: "PR #4401 is red on `gate`; read the log." };
  const held: Suppression = { key: original.causeKey, kind: "hold", holder: "worker-4401", reason: "GitHub reports an incident and the runner never started", order: original, claimedRow: null };
  const memory = memoryIo();

  assert.deepEqual(tickSuppressedAt({ h: memory, minutes: 0, f: facts(), suppressed: [held] }).filter((order) => order.cause === "pr-checks-failing"), [], "first seen: kept back, the hold has not run its 15 minutes");
  assert.deepEqual(tickSuppressedAt({ h: memory, minutes: 14, f: facts(), suppressed: [held] }).filter((order) => order.cause === "pr-checks-failing"), [], "14 minutes: still kept");
  const delivered = tickSuppressedAt({ h: memory, minutes: 15, f: facts(), suppressed: [held] }).filter((order) => order.cause === "pr-checks-failing");
  assert.equal(delivered.length, 1, "15 minutes: DELIVERED");
  assert.equal(delivered[0].session, "worker-4401", "to its holder");
  assert.equal(delivered[0].causeKey, original.causeKey, "as the original order, so the waker's dedupe sees the same cause");
  assert.match(delivered[0].prompt, /A HOLD KEPT THIS FROM YOU FOR 15 MINUTES/);
  assert.match(delivered[0].prompt, /runner never started/, "with the reason");
  assert.match(delivered[0].prompt, /PR #4401 is red on `gate`; read the log\./, "and the original order, whole");
});

test("#5100 (3b) A CLAIMED ROW WORKING THE REASON EXCUSES THE HOLD, however long it stands; and a suppression that ENDS starts its clock again", () => {
  const held: Suppression = { key: "k", kind: "shelving", holder: "product-manager", reason: "shelved behind #4999", order: null, claimedRow: 4999 };
  const free = { ...held, claimedRow: null };
  const quiet = expireSuppressions({ suppressed: [held], memo: {}, now: T0, minutes: 15 });
  assert.deepEqual(expireSuppressions({ suppressed: [held], memo: quiet.memo, now: T0 + 6 * 60 * MINUTE, minutes: 15 }).released, [], "six hours, a claimed row: left");

  const first = expireSuppressions({ suppressed: [free], memo: {}, now: T0, minutes: 15 });
  const gone = expireSuppressions({ suppressed: [], memo: first.memo, now: T0 + 10 * MINUTE, minutes: 15 });
  assert.deepEqual(gone.memo, {}, "ended: forgotten");
  const back = expireSuppressions({ suppressed: [free], memo: gone.memo, now: T0 + 20 * MINUTE, minutes: 15 });
  assert.deepEqual(back.released, [], "it came back at minute 20 and is a NEW suppression");

  const orderless = expireSuppressions({ suppressed: [free], memo: first.memo, now: T0 + 15 * MINUTE, minutes: 15 }).released;
  assert.equal(orderless.length, 1);
  assert.equal(orderless[0].subject, "suppression-expired", "with no original order held, the holder is still woken with the reason");
  assert.equal(orderless[0].session, "product-manager");
});

test("#5100 (3c) THE GATE'S OWN HOLD IS THE SUPPRESSION: `incidentSuppressions` carries the held order, and `machineryCanaryNow` delivers it after 15 minutes", () => {
  const order = { session: "worker-7", cause: "pr-checks-failing", subject: "pr-77", discriminator: "d", causeKey: "worker-7/pr-checks-failing/pr-77", prompt: "red" };
  const [suppression] = incidentSuppressions([{ subject: "pr-77", session: "worker-7", why: "runner never started" }], [order, { ...order, session: "other" }]);
  assert.equal(suppression.order, order, "matched on session AND subject AND cause");
  assert.equal(suppression.claimedRow, null, "no row can be working a GitHub incident");

  const directory = temporaryDirectory("machinery-canary-");
  const memory = memoryIo();
  const call = (nowMs: number) => machineryCanaryNow({ unread: [], unarmed: [], releaseRuns: { runs: [] } as any, ownerless: null, authorFallbacks: null, ejectedNetwork: null, conflictingIdle: null, verdictUndelivered: null, sessionPrOutside: null, boardTruthOffers: null, suppressions: [suppression], now: nowMs, dir: directory, run, io: memory.io });
  assert.deepEqual(call(T0).filter((o) => o.cause === "pr-checks-failing"), []);
  assert.equal(call(T0 + 16 * MINUTE).filter((o) => o.cause === "pr-checks-failing").length, 1, "the gate's call delivers it");
});

test("#5100 (3d) THE WAKER'S DEFERRED COUNT IS THE `wakes-held` SIGNAL: an absent file is UNREAD (null), never zero", () => {
  assert.equal(deferredWakeCount("/state", () => { throw new Error("ENOENT"); }), null);
  assert.equal(deferredWakeCount("/state", () => "a\t1\n\nb\t2\n"), 2);
  assert.equal(deferredWakeCount("/state", () => ""), 0);
});

test("#5100 (5) THE OPTIONS: on by default, set by `machineryCanary` in host.json, and a mistyped one is a problem with the defaults standing", () => {
  assert.deepEqual(parseCanaryOptions(null), { options: DEFAULT_CANARY_OPTIONS, problem: null });
  assert.equal(DEFAULT_CANARY_OPTIONS.enabled, true, "ON BY DEFAULT");
  assert.equal(DEFAULT_CANARY_OPTIONS.windowMinutes, 60);
  assert.equal(DEFAULT_CANARY_OPTIONS.suppressionMinutes, 15);
  const set = parseCanaryOptions(JSON.stringify({ machineryCanary: { windowMinutes: 30, degradeFactor: 3, minRise: 5, suppressionMinutes: 10 } }));
  assert.equal(set.problem, null);
  assert.deepEqual(set.options, { enabled: true, windowMinutes: 30, degradeFactor: 3, minRise: 5, suppressionMinutes: 10 });
  assert.equal(parseCanaryOptions(JSON.stringify({ machineryCanary: { enabled: false } })).options.enabled, false, "and it can be turned off");
  for (const bad of [{ windowMinutes: "60" }, { windowMinutes: 1 }, { degradeFactor: 0 }, { thresold: 2 }, { enabled: "no" }]) {
    assertMistypedOptionRefused(bad);
  }
  assert.notEqual(parseCanaryOptions("{not json").problem, null);
});

test("#5100 DISABLED: with the canary off the tick records nothing and orders nothing", () => {
  const memory = memoryIo();
  const orders = machineryCanaryTick({ now: T0, facts: facts(), dir: "/state", options: { ...OPTIONS, enabled: false }, io: memory.io });
  assert.deepEqual(orders, []);
  assert.equal(memory.store.text, null, "no state written");
});

test("#5100 A STATE FILE THAT IS NOT THE SHAPE STOPS THE CANARY AND SAYS SO: the tick does not throw", () => {
  const memory = memoryIo({ initial: "{\"hello\": 1}" });
  const orders = machineryCanaryTick({ now: T0, facts: facts(), dir: "/state", options: OPTIONS, io: memory.io });
  assert.deepEqual(orders, []);
  assert.match(memory.logs.join(""), /machinery-canary: could not run/);
  assert.equal(memory.store.text, "{\"hello\": 1}", "and the file is left as it was, not overwritten with an empty one");
});

test("#5100 THE STATE LANDS IN THE STATE DIRECTORY through the real IO, whole", () => {
  const directory = temporaryDirectory("machinery-canary-");
  machineryCanaryNow({ unread: [], unarmed: [], releaseRuns: null, ownerless: null, authorFallbacks: null, ejectedNetwork: null, conflictingIdle: null, verdictUndelivered: null, sessionPrOutside: null, boardTruthOffers: null, now: T0, dir: directory, run: () => "" });
  const state = parseCanaryState(readFileSync(join(directory, CANARY_STATE_FILE), "utf8"));
  assert.equal(state.samples.length, 1);
  assert.equal(state.samples[0].values[MACHINERY_SIGNALS.RELEASE_FAILURES], null, "a release read that was not made is null, not 0");
  assert.equal(state.samples[0].values[MACHINERY_SIGNALS.BLIND_TICKS], 0);
});

test("#5100 THE FLAG IS OFF UNTIL SOMEBODY TURNS IT ON: an absent record reads off, and turning it on records no `onAt` until the gate's tick finds it", () => {
  const state = emptyCanaryState();
  assert.equal(machineryFlagOn(state, FLAG), false, "DEFAULT OFF");
  const on = withMachineryFlag(state, { name: FLAG, on: true });
  assert.equal(machineryFlagOn(on, FLAG), true);
  assert.equal(on.flags[FLAG].onAt, null, "the hour begins at the gate's next tick, which is the tick that can sample");
  assert.equal(machineryFlagOn(withMachineryFlag(on, { name: FLAG, on: false }), FLAG), false);
});

test("#5100 THE TICK CALLS IT: the gate's `main` takes the canary's orders from `tickLanes`, once, after the hold holders (a SOURCE pin on placement only: `main` is not driven whole by any test, and the seam's behaviour is pinned below)", () => {
  const source = workGateSource();
  const calls = source.match(/const lanes = tickLanes\(/g) ?? [];
  assert.equal(calls.length, 1, "one call per tick: a second would sample twice and double every count");
  assert.ok(source.indexOf("holdHolderOrdersNow({") < source.indexOf("const lanes = tickLanes("), "after the hold holders, before the dead man's switch");
  assert.equal(source.match(/orders\.push\(\.\.\.lanes\.orders\)/g)?.length ?? 0, 1, "and the orders go in once");
});

/**
 * One tick's lanes, read through the seam `main` uses: the `blind-ticks` the canary sampled, and the lanes PARTIAL names.
 * @param lanes the lanes the tick read: the pull requests, the Ready rows, the other repositories and the paced skips
 * @param lanes.prs the pull requests read, or null when the list was refused
 * @param lanes.readyRows the Ready rows read, or null when they were refused
 * @param lanes.others the other repositories' reads that were refused
 * @param lanes.pacedSkips the repositories the gate paced out, with what each left unread
 */
const sampledTick = (lanes: SampledLanes) => {
  const memory = memoryIo();
  const { unread } = tickLanes({ ...lanes, unarmed: [], releaseRuns: null, ownerless: null, authorFallbacks: null, ejectedNetwork: null, conflictingIdle: null, verdictUndelivered: null, sessionPrOutside: null, boardTruthOffers: null, run: () => "", now: T0, dir: "/state", io: memory.io });
  return { blind: memory.state().samples[0].values[MACHINERY_SIGNALS.BLIND_TICKS], unread };
};

test("#1329 A REFUSED LANE IS BLIND, AND A PACED ONE IS NOT: a refused pull-request list, Ready rows or other repository samples `blind-ticks` as 1; a repository the gate paced out samples 0 and is still named on PARTIAL", () => {
  const refusedPulls = sampledTick({ prs: null, readyRows: [], others: [], pacedSkips: [] });
  assert.equal(refusedPulls.blind, 1, "the pull-request list was refused");
  assert.deepEqual(refusedPulls.unread, ["the pull-request list"], "and PARTIAL names it");
  assert.equal(sampledTick({ prs: [], readyRows: null, others: [], pacedSkips: [] }).blind, 1, "the Ready rows were refused");
  assert.equal(sampledTick({ prs: [], readyRows: [], others: [{ refused: ["the other repositories' lanes"] }], pacedSkips: [] }).blind, 1, "another repository's read was refused");

  const paced = [{ refused: pacedUnread({ paced: true, belowFloor: true, remaining: 10 }, { others: true }) }];
  const pacedTick = sampledTick({ prs: [], readyRows: [], others: [], pacedSkips: paced });
  assert.equal(pacedTick.blind, 0, "skipped by design is not blind");
  assert.deepEqual(pacedTick.unread, paced.flatMap((skip) => skip.refused), "PARTIAL still names the paced lanes, so they are never reported clean");
});

/** Who the tick says it is, for the report `cannotAskExit` writes. */
const ACCOUNT = () => ({ login: "worker-agent-org-1332", source: "test" });

/**
 * A tick whose two primary lanes were refused, through the seam `main` exits by: the one sample it owes the canary, and its report.
 * @param h the memory the tick writes its sample to, from `memoryIo`
 * @param now the time of the tick (ms)
 */
const blindTick = (h: ReturnType<typeof memoryIo>, now: number) => cannotAskExit({ prs: null, readyRows: null, identity: ACCOUNT, run: () => "", now, dir: "/state", io: h.io, write: () => {} });

test("#1332 (1) A CANNOT_ASK TICK RECORDS ONE BLIND SAMPLE AND EXITS CANNOT_ASK: both lanes refused reads `blind-ticks` 1 and says so on stderr; a tick that read a lane does neither", () => {
  const memory = memoryIo();
  const said: string[] = [];
  const code = cannotAskExit({ prs: null, readyRows: null, identity: ACCOUNT, run: () => "", now: T0, dir: "/state", io: memory.io, write: (text) => { said.push(text); } });
  assert.equal(code, EXIT.CANNOT_ASK, "the exit `main` takes");
  assert.match(said.join(""), /^CANNOT ASK: /, "the report says the tick examined nothing");
  assert.equal(memory.state().samples.length, 1, "the one sample the exit owes the canary");
  assert.equal(memory.state().samples[0].values[MACHINERY_SIGNALS.BLIND_TICKS], 1, "it was nothing before this change");

  const read = cannotAskExit({ prs: [], readyRows: null, identity: ACCOUNT, run: () => "", now: T0 + 10 * MINUTE, dir: "/state", io: memory.io, write: (text) => { said.push(text); } });
  assert.equal(read, null, "a tick that read the pull-request list is not CANNOT_ASK");
  assert.equal(memory.state().samples.length, 1, "and the exit records no sample for it");
  assert.equal(said.length, 1, "and says nothing");
});

test("#1332 (1b) `main` TAKES THE EXIT BEFORE IT READS THE REST (a SOURCE pin on placement only: `main` is not driven whole by any test; the exit's behaviour is pinned above)", () => {
  const source = workGateSource();
  const main = source.slice(source.indexOf("\nexport function main() {"));
  assert.ok(main.indexOf("cannotAskExit({") > 0, "`main` asks the seam");
  assert.ok(main.indexOf("cannotAskExit({") < main.indexOf("tickPacing()"), "before the pacing read, so a tick that could not read exits without reading more");
  assert.ok(main.includes("if (cannotAsk !== null) process.exit(cannotAsk);"), "and it exits with the code the seam returned");
});

test("#1332 (2) THE HELD-ORDER CLOCKS SURVIVE A TICK THAT ASKED NO SUPPRESSORS: a suppression first seen before a blind tick is delivered at fifteen minutes, not twenty", () => {
  const held: Suppression = { key: "k-1332", kind: "hold", holder: "worker-1332", reason: "GitHub reports an incident", order: null, claimedRow: null };
  const memory = memoryIo();
  tickSuppressedAt({ h: memory, minutes: 0, f: facts(), suppressed: [held] });
  blindTick(memory, T0 + 5 * MINUTE);
  assert.equal(memory.state().memo[`held:${held.key}`], T0, "the clock is still there after the blind tick, and still reads from minute 0");

  const delivered = tickSuppressedAt({ h: memory, minutes: 15, f: facts(), suppressed: [held] }).filter((order) => order.subject === "suppression-expired");
  assert.equal(delivered.length, 1, "DELIVERED at fifteen minutes");
});

test("#1332 (3) A REFUSED READ KEEPS THE APPROVED-UNQUEUED CLOCKS: a blind tick restarts neither the fifteen minutes nor the count", () => {
  const memory = memoryIo();
  tickAt(memory, 0, facts({ unarmed: [7] }));
  blindTick(memory, T0 + 5 * MINUTE);
  assert.equal(memory.state().memo["unarmed:7"], T0, "the clock of PR 7 is kept");

  tickAt(memory, 20, facts({ unarmed: [7] }));
  assert.equal(memory.state().samples.at(-1)?.values[MACHINERY_SIGNALS.APPROVED_UNQUEUED], 1, "PR 7 has been unqueued for twenty minutes, not restarted at the blind tick");
});

test("#1332 (4) THE THRESHOLD DURING A SHARED OUTAGE: an outage already running in the hour before is the baseline, so a flag switched on inside it is not reverted by it; a healthy hour then a sudden outage is", () => {
  const sustained = memoryIo();
  for (let minute = -60; minute <= -10; minute += 10) blindTick(sustained, T0 + minute * MINUTE);
  sustained.setFlag({ name: FLAG, on: true, signals: [MACHINERY_SIGNALS.BLIND_TICKS] });
  for (let minute = 0; minute <= 60; minute += 10) blindTick(sustained, T0 + minute * MINUTE);
  assert.equal(sustained.state().flags[FLAG].verdict, "passed", "the outage is in the baseline: six blind ticks against six is no rise");

  const sudden = memoryIo();
  for (let minute = -60; minute <= -10; minute += 10) tickAt(sudden, minute, facts());
  sudden.setFlag({ name: FLAG, on: true, signals: [MACHINERY_SIGNALS.BLIND_TICKS] });
  tickAt(sudden, 0, facts());
  for (let minute = 10; minute <= 30; minute += 10) blindTick(sudden, T0 + minute * MINUTE);
  assert.equal(sudden.state().flags[FLAG].verdict, "reverted", "a healthy hour then three blind ticks is a rise past the minimum");
});
