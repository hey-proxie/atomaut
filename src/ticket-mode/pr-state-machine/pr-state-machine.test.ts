import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import { cancelledStep, MAX_CANCELLED_RERUNS } from "./cancelled-run-transitions.ts";
import type { CancelledTries } from "./cancelled-run-transitions.types.ts";
import type { EventEffect, Random, Restore } from "./index.types.ts";
import type { Check } from "./pr-state-machine.types.ts";
import { checkStep, takenRerun } from "./red-check-transitions.ts";
import type { CheckStep, ReadCheck } from "./red-check-transitions.types.ts";
import { RED_RERUNS_PER_HEAD } from "./red-check-transitions/head-records.ts";

const MINUTE = 60_000;
const TICKET_MODE = fileURLToPath(new URL("../", import.meta.url));
const MODULE_FOLDER = fileURLToPath(new URL("./", import.meta.url));
const IMPORT_FROM = /\b(?:import|export)\b[^;"]*?\bfrom\s*"([^"]+)"|^\s*import\s*"([^"]+)"/gmu;
const CHECK = "suite";
const JOB = "https://github.com/a11ign/agent-org/actions/runs/1/job/2";
const SEQUENCES = 400;
const EVENTS_PER_SEQUENCE = 40;

/** What can happen to a pull request between two watches of the board. */
const EVENTS = ["red", "red-infra", "cancelled", "rerun-done", "push", "approval", "ejected", "reply", "refuse", "later", "busy", "merged", "closed"] as const;
type Event = (typeof EVENTS)[number];

const headOf = (pushes: number): string => `h${pushes}`.padEnd(40, "0");

/** The red check's log as the board reads it: the infrastructure's when `infrastructure` says why, else the code's. */
const checkRead = (infrastructure: string | null = null): ReadCheck =>
  ({ name: CHECK, lines: ["FAIL  src/a.test.ts > a test"], refusals: [], infrastructure, readable: true, detailsUrl: JOB });

/**
 * The record a step leaves for the head, or null when it leaves the one there.
 * @param step the step the machine came to
 */
const recordOf = (step: CheckStep): CheckHead | null => ("record" in step ? step.record : null);

/**
 * Whether a record says why its head waits: a round is the reason itself, and any other record has its card note.
 * @param record the record the board holds for the head
 */
const hasStatedReason = (record: CheckHead): boolean => record.step === "round" || (record.note ?? "") !== "";

/** Counts one rerun of the check at `head` in `counts`, as the code host takes it. */
function countRerun(counts: Map<string, number>, head: string): void {
  counts.set(head, (counts.get(head) ?? 0) + 1);
}

/** The pull request as the code host shows it, what the board holds of it, and what the machine did: events move it, and each watch runs the machine over it. */
class CheckWorld {
  #head: string;
  #pushes = 0;
  #state: "open" | "merged" | "closed" = "open";
  #check: Check = "green";
  #failedAt: number | null = null;
  #approved = false;
  #reply = false;
  #refuseNext = false;
  #busy = false;
  #now = Date.parse("2026-11-14T00:00:00Z");
  #record: CheckHead | undefined;
  #lastWait: string | null = null;
  readonly #repliesRead = new Set<string>();
  readonly #tries = new Map<string, CancelledTries>();
  readonly #reruns = new Map<string, number>();
  readonly #cancelledReruns = new Map<string, number>();
  /** What each event does to the pull request. */
  readonly #effects: Readonly<Record<Event, EventEffect>> = {
    red: () => { this.#red("code"); },
    ejected: () => { this.#red("code"); },
    "red-infra": () => { this.#red("infrastructure"); },
    cancelled: () => { this.#check = "cancelled"; },
    "rerun-done": (random) => { this.#rerunDone(random); },
    push: () => { this.#push(); },
    approval: () => { this.#approved = true; },
    reply: () => { this.#reply = true; },
    refuse: () => { this.#refuseNext = true; },
    later: () => { this.#now += 20 * MINUTE; },
    busy: () => { this.#busy = !this.#busy; },
    merged: () => { this.#state = "merged"; },
    closed: () => { this.#state = "closed"; },
  };
  /** The ends the machine came to. */
  readonly ends = new Set<"merged" | "closed" | "needs-a-person">();

  /** A pull request whose checks are green at its first head, with the board holding `record` for it. */
  constructor(record?: CheckHead) {
    this.#head = record?.head ?? headOf(0);
    this.#record = record;
  }

  /** One `event`, as the code host and the people around the pull request make it happen; `random` picks how a rerun ends. */
  happen(event: Event, random: Random): void {
    if (this.#state === "open") this.#effects[event](random);
  }

  /** The check at the head turns red, for `kind`, now. */
  #red(kind: "code" | "infrastructure"): void {
    this.#check = kind;
    this.#failedAt = this.#now;
  }

  /** What the code host does when the rerun it took finishes: green, red again for either reason, or cancelled again, as `random` picks. */
  #rerunDone(random: Random): void {
    if (this.#check !== "running") return;
    const outcome: Check = (["green", "code", "infrastructure", "cancelled"] as const)[Math.floor(random() * 4)];
    if (outcome === "code" || outcome === "infrastructure") this.#red(outcome);
    else this.#check = outcome;
  }

  /** A push: a new head whose checks run, unapproved and with no reply. */
  #push(): void {
    this.#pushes += 1;
    this.#head = headOf(this.#pushes);
    this.#check = "running";
    this.#failedAt = null;
    this.#approved = false;
    this.#reply = false;
  }

  /** One watch of the board: the red checks, then the cancelled runs, each as the pool answers them. */
  watch(): void {
    this.#lastWait = null;
    this.#watchChecks();
    this.#watchCancelled();
  }

  /** One watch of the pull request's red checks, as `answerChecks` makes it: the record it keeps or makes, and the end it comes to. */
  #watchChecks(): void {
    const failing = this.#isRed();
    const read = {
      state: this.#state, head: this.#head, failing: failing ? [CHECK] : [], failures: failing ? [{ name: CHECK, detailsUrl: JOB }] : [], failedAt: this.#failedAt,
      pendingRequired: this.#check === "running" ? [CHECK] : [],
    };
    const first = checkStep(this.#record, { on: "watch", read, now: this.#now });
    if (first.do === "end") {
      this.#endAs(first.as);
      return;
    }
    const step = this.#perform(this.#readFor(first));
    if (step.do === "wait") this.#lastWait = step.reason;
    else if (step.do === "name") this.ends.add("needs-a-person");
    this.#record = recordOf(step) ?? (this.#record?.head === this.#head ? this.#record : undefined);
  }

  #endAs(end: "merged" | "closed"): void {
    this.ends.add(end);
    this.#record = undefined;
  }

  /** The step a watch comes to once the logs or the replies `step` asks for are read, as `pool-checks.ts` reads them. */
  #readFor(step: CheckStep): CheckStep {
    if (step.do === "read-logs") return this.#logsStep();
    return step.do === "read-replies" ? this.#readReplies() : step;
  }

  #logsStep(): CheckStep {
    const check = this.#readCheck();
    const reds = check.infrastructure === null ? { own: [check], infrastructure: [], outside: 0 } : { own: [], infrastructure: [check], outside: 0 };
    return checkStep(this.#record, { on: "logs", head: this.#head, reds, failedAt: this.#failedAt, now: this.#now });
  }

  /** The red check as the board reads it. */
  #readCheck(): ReadCheck {
    return checkRead(this.#check === "infrastructure" ? "a runner was lost or a rate limit was hit" : undefined);
  }

  /** A round's replies, read once for each round at a head: a rerun when the worker's reply says the failure is not its change's. */
  #readReplies(): CheckStep {
    const round = `${this.#head}@${this.#record?.answeredTo}`;
    if (this.#repliesRead.has(round)) return { do: "nothing" };
    this.#repliesRead.add(round);
    return this.#reply ? checkStep(this.#record, { on: "unrelated-reply", head: this.#head, checks: [this.#readCheck()], failedAt: this.#failedAt, now: this.#now }) : { do: "nothing" };
  }

  /** Makes the rerun `step` names, or feeds the host's refusal back, as `pool-checks.ts` does. */
  #perform(step: CheckStep): CheckStep {
    if (step.do !== "rerun") return step;
    if (this.#refuses()) return checkStep(this.#record, { on: "refused", head: this.#head, rerun: step, why: "HTTP 403", failedAt: this.#failedAt, now: this.#now });
    countRerun(this.#reruns, this.#head);
    this.#check = "running";
    return takenRerun(step, this.#now);
  }

  /** Whether the code host refuses the next rerun, once. */
  #refuses(): boolean {
    const refused = this.#refuseNext;
    this.#refuseNext = false;
    return refused;
  }

  /**
   * One watch of the cancelled runs that block the head, as `rerunCancelledGate` makes it. A refused rerun is logged with its reason, which the run's timeline shows, and asked again on the next watch.
   */
  #watchCancelled(): void {
    if (this.#state !== "open" || !this.#approved || this.#check !== "cancelled") return;
    const tries = this.#tries.get(this.#head) ?? { taken: 0, refused: 0, stopped: false };
    const first = cancelledStep(tries, "unread");
    const step = first.do === "ask-busy" ? cancelledStep(tries, this.#busy) : first;
    if (step.do === "leave" || step.do === "wait") this.#lastWait = step.reason;
    else if (step.do === "stop") {
      this.#tries.set(this.#head, { ...tries, stopped: true });
      this.ends.add("needs-a-person");
    }
    if (step.do !== "rerun") return;
    if (this.#refuses()) {
      this.#recordRefused(tries);
      return;
    }
    this.#tries.set(this.#head, { ...tries, taken: tries.taken + 1 });
    countRerun(this.#cancelledReruns, this.#head);
    this.#check = "running";
  }

  #recordRefused(tries: CancelledTries): void {
    this.#lastWait = "could not rerun it (HTTP 403)";
    this.#tries.set(this.#head, { ...tries, refused: tries.refused + 1 });
  }

  /** Asserts the bounds and the reason after a watch: reruns of the red check and of the cancelled runs stay within their bounds at the head, and a wait shows why. `where` names the seed and event. */
  assertWithinBounds(where: string): void {
    assert.ok((this.#reruns.get(this.#head) ?? 0) <= RED_RERUNS_PER_HEAD, `${where}: the red check was rerun more than ${RED_RERUNS_PER_HEAD} times at one head`);
    assert.ok((this.#cancelledReruns.get(this.#head) ?? 0) <= MAX_CANCELLED_RERUNS, `${where}: the cancelled runs were rerun more than ${MAX_CANCELLED_RERUNS} times at one head`);
    if (this.#waits()) assert.ok((this.#shownReason() ?? "") !== "", `${where}: the pull request waits at ${this.#head.slice(0, 8)} with no reason shown (record ${JSON.stringify(this.#record)})`);
  }

  /** Whether the pull request waits on something at its head: a red check, or a cancelled one that blocks it once approved. */
  #waits(): boolean {
    return this.#state === "open" && (this.#isRed() || (this.#check === "cancelled" && this.#approved));
  }

  /** Whether the check at the head failed, for the code or the infrastructure. */
  #isRed(): boolean {
    return this.#check === "code" || this.#check === "infrastructure";
  }

  /** Why the pull request waits after a watch, or null when it waits silently: its record at the head says why (a round is the reason itself), or the watch's step gave one. */
  #shownReason(): string | null {
    const record = this.#record;
    if (record?.head === this.#head && hasStatedReason(record)) return record.note ?? "a worker's round answers the red checks";
    if (this.#tries.get(this.#head)?.stopped === true) return "the board has stopped rerunning the cancelled runs";
    return this.#lastWait;
  }
}

function endsReachedFrom(record: CheckHead | undefined): Set<string> {
  const reached = new Set<string>(record?.step === "named" ? ["needs-a-person"] : []);
  for (let seed = 1; seed <= SEQUENCES && reached.size < 3; seed += 1) assertSequenceWithinBounds(seed, record).forEach((end) => reached.add(end));
  return reached;
}

/** Runs one random sequence from the seed `seed` and the board's `record`, asserting the bounds and the reasons after every watch, and returns the ends it came to. */
function assertSequenceWithinBounds(seed: number, record?: CheckHead): Set<string> {
  const random = generator(seed);
  const world = new CheckWorld(record);
  for (let index = 0; index < EVENTS_PER_SEQUENCE; index += 1) assertEventWithinBounds(world, random, `seed ${seed}, event ${index}`);
  return world.ends;
}

function assertEventWithinBounds(world: CheckWorld, random: Random, where: string): void {
  const event = EVENTS[Math.floor(random() * EVENTS.length)];
  world.happen(event, random);
  world.watch();
  world.assertWithinBounds(`${where} (${event})`);
}

/**
 * A seeded generator (mulberry32): a failing sequence is found again from its seed.
 * @param seed the number the sequence of random numbers starts from
 */
function generator(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

test("A11-437: in any random sequence of red, cancelled, rerun, ejected, push and approval events, a check is rerun within the bound at one head, and every wait shows a reason", () => {
  for (let seed = 1; seed <= SEQUENCES; seed += 1) assertSequenceWithinBounds(seed);
});

/** The start states of a pull request's checks the property enumerates: no record, and one of each step the machine records. */
const HEAD = headOf(0);
const START_STATES: Readonly<Record<string, CheckHead | undefined>> = {
  "no record": undefined,
  "a round": { head: HEAD, step: "round" },
  "a round that says what it answered": { head: HEAD, step: "round", answeredTo: Date.parse("2026-11-14T00:00:00Z"), reruns: 1 },
  "a rerun of the code's checks": { head: HEAD, step: "rerun", note: "Reran suite", rerun: { for: "code", at: Date.parse("2026-11-14T00:00:00Z"), candidates: [{ test: "a", check: CHECK, run: JOB }] } },
  "a rerun a reply asked for": { head: HEAD, step: "rerun", note: "Reran suite", rerun: { for: "reply", at: Date.parse("2026-11-14T00:00:00Z"), candidates: [{ test: "a", check: CHECK, run: JOB }] } },
  "an infrastructure rerun": { head: HEAD, step: "rerun", note: "Reran suite: a runner was lost" },
  "named for a person": { head: HEAD, step: "named", note: "a person decides" },
};

test("A11-437: from every start state, merged, closed and needs-a-person are each reachable", () => {
  for (const [name, record] of Object.entries(START_STATES)) assert.deepEqual([...endsReachedFrom(record)].toSorted(compareCodeUnits),["closed", "merged", "needs-a-person"], `from ${name}`);
});

const ANSWERED = Date.parse("2026-11-14T00:00:00Z");
const LATER = ANSWERED + 3 * MINUTE;

/** The watch of a head whose record is `known` and whose check is red and finished at `failedAt`, ten minutes after the answered failure. */
const redAt = (known: CheckHead | undefined, failedAt: number | null): CheckStep =>
  checkStep(known, { on: "watch", read: { head: HEAD, failing: [CHECK], failures: [{ name: CHECK, detailsUrl: JOB }], failedAt, pendingRequired: [] }, now: ANSWERED + 10 * MINUTE });

/** What the logs of a red check of the code's own, finished at `failedAt`, come to at a head whose record is `known`. */
const ownLogs = (known: CheckHead | undefined, failedAt: number | null = LATER): CheckStep =>
  checkStep(known, { on: "logs", head: HEAD, reds: { own: [checkRead()], infrastructure: [], outside: 0 }, failedAt, now: LATER + MINUTE });

const ROUND_ANSWERED: CheckHead = { head: HEAD, step: "round", answeredTo: ANSWERED };

test("HEY-583: a check that fails after a round at the same head is rerun once, and failing again goes to a round that says what it answered", () => {
  assert.equal(redAt(ROUND_ANSWERED, LATER).do, "read-logs");
  const rerun = ownLogs(ROUND_ANSWERED);
  assert.deepEqual([rerun.do, recordOf(rerun)?.reruns], ["rerun", 1]);
  const again = ownLogs(present(recordOf(rerun), "the rerun's record"), LATER + MINUTE);
  assert.deepEqual(recordOf(again), { head: HEAD, step: "round", answeredTo: LATER + MINUTE, reruns: 1 });
});

test("HEY-583: the failure a round answered starts no second round, and a record that says nothing of it takes none as new", () => {
  assert.deepEqual([redAt(ROUND_ANSWERED, ANSWERED).do, redAt(ROUND_ANSWERED, null).do, redAt({ head: HEAD, step: "round" }, LATER).do], ["read-replies", "read-replies", "read-replies"]);
});

test("HEY-583: a later failure is new after a person's item only once its note is gone", () => {
  const standing: CheckHead = { head: HEAD, step: "named", note: "a person decides", answeredTo: ANSWERED };
  const over: CheckHead = { head: HEAD, step: "named", answeredTo: ANSWERED };
  assert.deepEqual([redAt(standing, LATER).do, redAt(over, LATER).do, redAt(over, ANSWERED).do, redAt({ head: HEAD, step: "named" }, LATER).do], ["nothing", "read-logs", "nothing", "nothing"]);
});

test("HEY-583: at the rerun bound a later failure goes to a round with no rerun, and an infrastructure failure or a reply's rerun to a person", () => {
  const spent: CheckHead = { ...ROUND_ANSWERED, reruns: RED_RERUNS_PER_HEAD };
  assert.deepEqual(recordOf(ownLogs(spent)), { head: HEAD, step: "round", answeredTo: LATER, reruns: RED_RERUNS_PER_HEAD });
  const lost = checkStep(spent, { on: "logs", head: HEAD, reds: { own: [], infrastructure: [checkRead("a runner was lost")], outside: 0 }, failedAt: LATER, now: LATER });
  const replied = checkStep(spent, { on: "unrelated-reply", head: HEAD, checks: [checkRead()], failedAt: LATER, now: LATER });
  assert.deepEqual([lost, replied].map((step) => [step.do, recordOf(step)?.answeredTo, recordOf(step)?.reruns]), [["name", LATER, 3], ["name", LATER, 3]]);
  assert.match(recordOf(replied)?.note ?? "", /had its 3 reruns: a person decides$/u);
  assert.equal(ownLogs({ ...spent, reruns: RED_RERUNS_PER_HEAD - 1 }).do, "rerun", "one below the bound still reruns");
});

test("HEY-583: every rerun is counted at its head, and a new head starts at none", () => {
  const known: CheckHead = { ...ROUND_ANSWERED, reruns: 1 };
  const infrastructure = checkStep(known, { on: "logs", head: HEAD, reds: { own: [], infrastructure: [checkRead("a runner was lost")], outside: 0 }, failedAt: LATER, now: LATER });
  const reply = checkStep(known, { on: "unrelated-reply", head: HEAD, checks: [checkRead()], failedAt: LATER, now: LATER });
  assert.deepEqual([ownLogs(known), infrastructure, reply].map((step) => recordOf(step)?.reruns), [2, 2, 2]);
  const moved: CheckHead = { ...known, head: headOf(9), reruns: RED_RERUNS_PER_HEAD };
  assert.equal(recordOf(ownLogs(moved))?.reruns, 1);
});

test("HEY-583: a record names the failure it answered, or when it was decided where the host says no time", () => {
  const rerun = ownLogs(undefined);
  assert.ok(rerun.do === "rerun");
  const refused = checkStep(undefined, { on: "refused", head: HEAD, rerun, why: "HTTP 403", failedAt: LATER, now: LATER + 9 });
  assert.deepEqual([recordOf(refused)?.answeredTo, recordOf(ownLogs(rerun.record, null))?.answeredTo], [LATER, LATER + MINUTE]);
});

test("HEY-583: a reply's rerun the host refuses names a person in its own words", () => {
  const reply = checkStep(ROUND_ANSWERED, { on: "unrelated-reply", head: HEAD, checks: [checkRead()], failedAt: ANSWERED, now: LATER });
  assert.ok(reply.do === "rerun");
  const refused = checkStep(ROUND_ANSWERED, { on: "refused", head: HEAD, rerun: reply, why: "HTTP 403", failedAt: ANSWERED, now: LATER });
  assert.match(recordOf(refused)?.note ?? "", /the worker's reply says the failure is not from the change, but it could not be rerun \(HTTP 403\): a person decides$/u);
});

test("HEY-583: while a newer run of the workflow is going, a red check waits, for at most 45 minutes after it failed", () => {
  const busyAt = (known: CheckHead | undefined, failedAt: number | null, now: number): string =>
    checkStep(known, { on: "watch", read: { head: HEAD, failing: [CHECK], failures: [{ name: CHECK, detailsUrl: JOB }], failedAt, pendingRequired: [] }, now, busy: true }).do;
  assert.deepEqual([busyAt(undefined, ANSWERED, ANSWERED + 44 * MINUTE), busyAt(ROUND_ANSWERED, ANSWERED, ANSWERED + MINUTE)], ["wait", "wait"]);
  assert.deepEqual([busyAt(undefined, ANSWERED, ANSWERED + 45 * MINUTE), busyAt(undefined, null, ANSWERED), busyAt({ head: HEAD, step: "named", note: "a person decides" }, ANSWERED, ANSWERED)], ["read-logs", "read-logs", "nothing"]);
});

test("A11-437: the transition functions read no file, network or clock: the module imports only types, words and pure helpers", () => {
  const files = transitionFiles();
  assert.deepEqual([...new Set(files.flatMap(importedFromTicketMode))].toSorted(compareCodeUnits), [...TRANSITION_IMPORTS].toSorted(compareCodeUnits));
  for (const file of files) assert.doesNotMatch(readFileSync(file, "utf8"), /Date\.now|new Date\(|performance\.now|process\.|fetch\(|node:/u, "no clock, environment, network or node module");
  assertTransitionsWithClockBanned();
});

const TRANSITION_IMPORTS = ["../lib/present.ts", "../plugins/contracts/code-host.ts", "./board-view/view-types-and-filters.ts", "./board-view/check-rerun-record.types.ts", "./board-view/queue-head.types.ts", "./board-view/pull-requests/not-merging.ts", "./board-view/pull-requests/cancelled-rerun-words.ts", "./check-failures/job-failure.types.ts", "./pool-checks/pool-checks.ts", "./board-view/pull-requests/pull-settled.ts", "../plugins/contracts/tracker-records.types.ts", "../lib/values/without-keys.ts", "../lib/text/level-line.ts", "./queue-mends/held-removals.ts"];

function transitionFiles(): string[] {
  return readdirSync(MODULE_FOLDER, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts")).toSorted(compareCodeUnits).map((name) => join(MODULE_FOLDER, name));
}

function importedFromTicketMode(file: string): string[] {
  const specs = readFileSync(file, "utf8").matchAll(IMPORT_FROM).map(([, from, bare]) => from ?? bare).toArray();
  return specs.flatMap((spec) => {
    if (!spec.startsWith(".")) return [spec];
    const target = resolve(dirname(file), spec);
    if (isInsideFolder(target)) return [];
    const relativePath = relative(TICKET_MODE, target);
    return [relativePath.startsWith("..") ? relativePath : `./${relativePath}`];
  });
}

function isInsideFolder(target: string): boolean {
  return !relative(MODULE_FOLDER, target).startsWith("..");
}

function assertTransitionsWithClockBanned(): void {
  const restore = banClock();
  try {
    assertRedCheckReadsLogs();
    assert.equal(cancelledStep({ taken: 0, refused: 0, stopped: false }, false).do, "rerun");
  } finally {
    restore();
  }
}

function assertRedCheckReadsLogs(): void {
  const step = checkStep(undefined, { on: "watch", read: { head: HEAD, failing: [CHECK], failures: [{ name: CHECK, detailsUrl: JOB }], failedAt: 1, pendingRequired: [] }, now: 2 });
  assert.equal(step.do, "read-logs");
}

function banClock(): Restore {
  const realNow = Date.now;
  Date.now = () => { throw new Error("the transition read the clock"); };
  return () => { Date.now = realNow; };
}

test("A11-437: the bounds: a check red at a head is rerun before a round, a person is named after the rerun a reply asked for, and the cancelled runs are rerun twice and then stopped", () => {
  const read = { head: HEAD, failing: [CHECK], failures: [{ name: CHECK, detailsUrl: JOB }], failedAt: 1, pendingRequired: [] };
  const own = checkRead();
  assert.equal(checkStep(undefined, { on: "watch", read, now: 2 }).do, "read-logs");
  const first = checkStep(undefined, { on: "logs", head: HEAD, reds: { own: [own], infrastructure: [], outside: 0 }, failedAt: 1, now: 2 });
  assert.deepEqual([first.do, first.do === "rerun" ? first.for : null], ["rerun", "code"]);
  const again = checkStep(first.do === "rerun" ? first.record : undefined, { on: "logs", head: HEAD, reds: { own: [own], infrastructure: [], outside: 0 }, failedAt: 1, now: 20 * MINUTE });
  assert.equal(again.do, "round");
  const reply = checkStep({ head: HEAD, step: "round" }, { on: "unrelated-reply", head: HEAD, checks: [own], failedAt: 1, now: 30 * MINUTE });
  const named = checkStep(reply.do === "rerun" ? reply.record : undefined, { on: "logs", head: HEAD, reds: { own: [own], infrastructure: [], outside: 0 }, failedAt: 1, now: 60 * MINUTE });
  assert.deepEqual([reply.do, named.do], ["rerun", "name"]);
  const steps = [0, 1, 2].map((taken) => cancelledStep({ taken, refused: 0, stopped: false }, false).do);
  assert.deepEqual(steps, ["rerun", "rerun", "stop"]);
  assert.equal(cancelledStep({ taken: 0, refused: 0, stopped: false }, true).do, "wait");
});

