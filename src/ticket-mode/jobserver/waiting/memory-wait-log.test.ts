/** HEY-615: the board's log says once what a wait for memory needed and what held the rest, and once how long it was */
import assert from "node:assert/strict";
import { test } from "node:test";

import { FLOOR, GB, hostSample } from "../../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk } from "../desk.test.support.ts";
import type { MadeDesk } from "../desk.test.support.types.ts";
import type { Judging, Waiter } from "../desk.types.ts";
import { freeWhenShort } from "../desk/desk-turns.ts";
import type { Look } from "../index.types.ts";
import { endingOf, MemoryWaitLog } from "./memory-wait-log.ts";

const waitLines = ({ world }: MadeDesk): string[] => world.logged.filter((line) => line.includes("memory"));

/** A desk whose host has 4 GB over its floor, 1 GB of it leased, and an ask of 5 GB that waits there: on an empty ledger it would be given what is free. */
function waitingFor5() {
  const made = madeUpDesk();
  made.world.sample = hostSample({ availableBytes: FLOOR + 4 * GB });
  asked(made.desk, { pid: 2, name: "held", jobs: 1, memoryBytes: GB });
  const pending = asked(made.desk, { pid: 1, name: "five", jobs: 1, memoryBytes: 5 * GB, wait: true });
  return { ...made, ...pending };
}

test("HEY-615: a wait for memory logs one line at its start and one, with its minutes, when it is granted", () => {
  const made = waitingFor5();
  made.desk.sweep();
  made.desk.sweep();
  assert.deepEqual(waitLines(made), ['jobserver: "five" (agent-org-run-HEY_1) waits for memory: needs about 5.0 GB, 1.5 GB free, 1.5 GB may be leased of 8.0 GB available: floor 4.0 GB, 1.0 GB booked by running leases and not used, 0.0 GB held for a booking to grow back, 0.0 GB for services outside runs, 1.5 GB for short work']);
  made.world.now += 3 * 60_000;
  made.world.sample = hostSample();
  made.desk.sweep();
  made.desk.sweep();
  assert.equal(made.answers.at(-1)?.ok, true);
  assert.deepEqual(waitLines(made).slice(1), ['jobserver: "five" (agent-org-run-HEY_1) waited 3 min since it was first short of memory: granted']);
});

test("HEY-615: a wait that is given up is said to be, once", () => {
  const made = waitingFor5();
  made.withdraw();
  made.withdraw();
  made.desk.sweep();
  assert.deepEqual(waitLines(made).slice(1), ['jobserver: "five" (agent-org-run-HEY_1) waited 0 min since it was first short of memory: given up']);
});

test("HEY-615: what running leases booked and do not use is said", () => {
  const made = madeUpDesk();
  made.world.sample = hostSample({ availableBytes: FLOOR + 10 * GB });
  asked(made.desk, { pid: 2, name: "held", jobs: 1, memoryBytes: 6 * GB, scope: "held.scope" });
  asked(made.desk, { pid: 1, name: "five", jobs: 1, memoryBytes: 5 * GB, wait: true });
  assert.match(waitLines(made)[0] ?? "", /"five" .* 6\.0 GB booked by running leases and not used/);
});

test("HEY-615: an ask that first waits for cores is said to wait for memory once it does", () => {
  const made = madeUpDesk();
  made.world.sample = hostSample({ cores: 4 });
  asked(made.desk, { pid: 2, name: "held", jobs: 1 });
  asked(made.desk, { pid: 1, name: "five", jobs: 2, memoryBytes: 5 * GB, wait: true });
  assert.deepEqual(waitLines(made), []);
  made.world.sample = hostSample({ cores: 4, availableBytes: FLOOR });
  made.desk.sweep();
  assert.equal(waitLines(made).length, 1);
});

test("HEY-615: a wait for cores logs nothing, at its start or its end", () => {
  const made = madeUpDesk();
  made.world.sample = hostSample({ cores: 4 });
  asked(made.desk, { pid: 2, name: "held", jobs: 1 });
  const waiting = asked(made.desk, { pid: 1, name: "cores", jobs: 2, wait: true });
  assert.match(JSON.stringify(waiting.answers), /cores that live runs/);
  made.desk.sweep();
  waiting.withdraw();
  assert.deepEqual(waitLines(made), []);
});

test("HEY-615: a suite that waits for memory is said too", () => {
  const made = madeUpDesk();
  asked(made.desk, { pid: 1, name: "run" });
  made.world.sample = hostSample({ availableBytes: FLOOR - GB });
  made.desk.suite({ pid: 1, by: {} }, () => {});
  assert.match(waitLines(made)[0] ?? "", /"run" \(agent-org-run-HEY_1\) waits for memory: the host has 3\.0 GB available/);
});

test("HEY-615: an ask short of cores and of memory at once is said to wait for memory", () => {
  const made = madeUpDesk();
  made.world.sample = hostSample({ cores: 4, availableBytes: FLOOR + 4 * GB });
  asked(made.desk, { pid: 1, name: "held", jobs: 1, memoryBytes: GB });
  asked(made.desk, { pid: 1, name: "both", jobs: 1, memoryBytes: 5 * GB, wait: true });
  assert.match(waitLines(made)[0] ?? "", /"both" \(agent-org-run-HEY_1\) waits for CPU: .*, and for memory; it needs 5\.0 GB, /);
});

test("HEY-615: a wait whose words say what it needs is given no second figure", () => {
  const made = madeUpDesk();
  made.world.sample = hostSample({ availableBytes: FLOOR + 4 * GB });
  asked(made.desk, { pid: 2, name: "held", jobs: 1, memoryBytes: GB });
  asked(made.desk, { pid: 1, name: "least", jobs: 8, minJobs: 4, memoryBytes: 8 * GB, wait: true });
  assert.match(waitLines(made)[0] ?? "", /needs about 4\.0 GB/);
  assert.doesNotMatch(waitLines(made)[0] ?? "", /it needs/);
});

test("HEY-615: a suite beside one that runs books nothing, so no need is said, and its lease ending is how its wait ends", () => {
  const made = madeUpDesk();
  asked(made.desk, { pid: 1, name: "run" });
  made.desk.suite({ pid: 1, by: {} }, () => {});
  made.world.sample = hostSample({ availableBytes: FLOOR - GB });
  made.desk.suite({ pid: 1, by: {} }, () => {});
  assert.doesNotMatch(waitLines(made)[0] ?? "", /it needs/);
  made.desk.release("lease-1");
  made.world.sample = hostSample();
  made.desk.sweep();
  assert.match(waitLines(made)[1] ?? "", /: over with its lease$/);
});

test("HEY-615: a resume that waits for memory and is booked again by another way ends as granted", () => {
  const made = madeUpDesk();
  const by = {};
  asked(made.desk, { pid: 1, name: "run", jobs: 1, memoryBytes: 5 * GB });
  made.desk.park(1, by);
  made.world.sample = hostSample({ availableBytes: FLOOR - GB });
  made.desk.resume(1, () => {});
  made.desk.unpark(1, by);
  made.desk.sweep();
  assert.match(waitLines(made)[1] ?? "", /: granted$/);
});

const UNREAD: Look["sample"] = { at: 0, unavailable: "no PSI", cores: 16, freeBytes: GB };
const ASKER: Waiter = { ask: { pid: 7, name: "seen" }, asker: { unit: null, pid: 7 }, reply: () => {}, since: 0, service: null, patience: { from: 0 } };

/** What a log says of {@link ASKER} when a look finds it with the `shortage` on a host of `sample`. */
function said(shortage: string | null, sample: Look["sample"]): string[] {
  const lines: string[] = [];
  const log = new MemoryWaitLog({ now: () => 0, log: (line) => {
    lines.push(line);
  } });
  log.looked({ waiter: ASKER, shortage: () => shortage, isShort: () => false, neededBytes: () => 0, look: () => ({ sample, state: null, ledger: [], runCores: 0 }) });
  return lines;
}

test("HEY-615: an ask nothing is short for says nothing, and a host that cannot be read gives no figures", () => {
  assert.deepEqual(said(null, hostSample()), []);
  assert.deepEqual(said("waits for memory: the host is full", UNREAD), [`jobserver: "seen" (a person's shell) waits for memory: the host is full`]);
});

test("HEY-615: a suite beside a run is over with its lease when its process holds only a detached one", () => {
  const beside: Waiter = { ...ASKER, below: true };
  const lease = { id: "l", unit: null, name: "seen", jobs: 1, memoryBytes: GB, pid: 7, at: 0, baselineBytes: 0 };
  assert.equal(endingOf(beside, [lease]), "granted");
  assert.equal(endingOf(beside, [{ ...lease, detached: true }]), "over with its lease");
  assert.equal(endingOf(ASKER, []), "granted");
});

/** What the turns are judged by, reduced to a look at an empty ledger on a host of `sample`. */
const judgingOn = (sample: Look["sample"]): Judging => ({ look: () => ({ sample, state: null, ledger: [], runCores: 0 }) }) as unknown as Judging;

test("HEY-615: free cores are said of an ask only when cores are why it waits and the host can be read", () => {
  const read = judgingOn(hostSample({ cores: 8 }));
  assert.equal(freeWhenShort(read, ASKER, "waits for CPU: asks for 9 jobs, 6 free"), 6);
  assert.equal(freeWhenShort(read, ASKER, "waits for memory: needs about 1.0 GB"), null);
  assert.equal(freeWhenShort(read, ASKER, null), null);
  assert.equal(freeWhenShort(judgingOn(UNREAD), ASKER, "waits for CPU: asks for 9 jobs, 6 free"), null);
});

test("HEY-615: a resume of a process with no lease, or whose lease is not parked, is answered at once", () => {
  const { desk } = madeUpDesk();
  const answers: unknown[] = [];
  desk.resume(1, (answer) => {
    answers.push(answer.ok);
  });
  asked(desk, { pid: 1, name: "run" });
  desk.resume(1, (answer) => {
    answers.push(answer.ok);
  });
  assert.deepEqual([answers, desk.waiting()], [[false, true], []]);
});
