/**
 * Shared fixture for the converse tests: a run over a real ledger and a queue file, with a fake provider as the chairman's phone, and the two case kits the subjects register their tests with.
 */

import assert from "node:assert/strict";
import { join } from "node:path";
import { test as skippableTest } from "node:test";

import { createConverse } from "../converse.ts";
import type { QueuePort } from "../converse.types.ts";
import { createInbound } from "../inbound.ts";
import type { Handled } from "../inbound.types.ts";
import { createLedger, readLedgerLines } from "../ledger/ledger.ts";
import { createFakeProvider } from "../providers/fake-provider.ts";
import type { Accepted, CaseKit, Converse, JsConverse, LedgerLine, RunOptions, Send, TestBody, Wiring } from "./converse-fixture.test.support.types.ts";
import { CHAIRMAN, ROSTER } from "./converse-fixture/chairman-and-seats.test.support.ts";
import { entries, START } from "./converse-fixture/queue-file.test.support.ts";
import { delivered } from "./converse-fixture/queue-ports.test.support.ts";
import { recordingQueue } from "./converse-fixture/queue-watch.test.support.ts";
import { scratch } from "./converse-fixture/scratch.test.support.ts";

const runCounter = { next: 0 };

/**
 * @param lines the ledger's lines
 * @returns the converse line of the run's ledger: the one the module wrote for the message
 */
export function converseLineOf(lines: LedgerLine[]): LedgerLine {
  const line = lines.find((candidate) => candidate.origin === "converse");
  if (line === undefined) throw new TypeError("the ledger holds no converse line");
  return line;
}

/**
 * @param queue the queue port the cases drive
 * @param label the group's name, `fake` or `real`
 * @param skip the reason the real queue cannot load, or false. It is on each test and not on the `describe()` that holds them, because rstest's shim refuses a `describe()`
 * option by name (a dropped `{ skip }` would RUN what node:test skips).
 */
export function kitFor(queue: QueuePort, label: string, skip: string | false): CaseKit {
  const test = (name: string, body: TestBody) => skippableTest(name, { skip }, body);
  const ready = (more: RunOptions = {}) => harness({ queue, ...more });
  return { test, ready, queue, label };
}

/**
 * One run: an inbound over a real ledger, the module over a queue file, a fake provider as the chairman's phone. `queue` undefined is the REAL port, and `live` and `until` are the module's.
 * @param options the run's settings, each optional
 * @param options.queue the queue port; undefined is the REAL port
 * @param options.roster the seats the agents() call reports
 * @param options.send how the chairman's phone is written to, the fake provider by default
 * @param options.live the sessions typed into while working (HEY-69)
 * @param options.until the signal that tells the module when to give up
 */
export function harness(options: RunOptions = {}) {
  const { queuePath, ledgerPath } = freshRun();
  const provider = createFakeProvider();
  const clock = { at: START };
  const ledger = createLedger({ path: ledgerPath, now: () => (clock.at += 1000) });
  const events: string[] = [];
  const { converse, accept, said } = converseOver({ queuePath, ledger, clock, events, provider, options });
  return { queuePath, provider, clock, events, said, converse, accept, ledgerLines: () => readLedgerLines(ledgerPath), queued: () => entries(queuePath), delivered: () => [...delivered] };
}

/** Where a run's ledger and queue file are: a directory of its own, and nothing delivered yet. */
function freshRun() {
  runCounter.next += 1;
  const directory = join(scratch, `run-${runCounter.next}`);
  delivered.length = 0;
  return { ledgerPath: join(directory, "ledger.jsonl"), queuePath: join(directory, "queue") };
}

function converseOver({ queuePath, ledger, clock, events, provider, options }: Wiring) {
  const { queue, roster = ROSTER, send, live, until } = options;
  const inbound = createInbound({ ledger, chairman: CHAIRMAN });
  const said = recordingQueue(queue, events);
  const tellChairman: Send = send ?? ((message) => provider.send(message));
  const converse = createConverse({ chairman: CHAIRMAN, queuePath, ledger, send: recordingSend(events, tellChairman), agents: () => roster, now: () => clock.at, queue: said.port, live, until });
  return { converse: converseFromJs(converse), accept: (update: unknown) => acceptedFrom(inbound, update), said: said.words };
}

function recordingSend(events: string[], tellChairman: Send): Send {
  return (message) => { events.push(`send: ${message.text}`); return tellChairman(message); };
}

/**
 * @param converse the object `createConverse` returned
 * @returns the same object as a JavaScript caller reaches it: the compiler does not check what such a caller passes, and the refusals the tests name are the runtime's own
 */
function converseFromJs(converse: Converse): JsConverse {
  return converse;
}

function acceptedFrom(inbound: ReturnType<typeof createInbound>, update: unknown): Accepted {
  const action = inbound.handle(update);
  assert.equal(action.action, "forward", `the fixture update must be forwarded by the inbound core (it said ${action.action})`);
  return acceptedOf(action);
}

/**
 * @param action the value the inbound core returned
 * @returns the accepted value of a forwarded action, and `undefined` for any other action: what a `.accepted` read gives
 */
export function acceptedIfAny(action: Handled): Accepted | undefined {
  return action.action === "forward" ? action.accepted : undefined;
}

export function acceptedOf(action: Handled): Accepted {
  if (action.action !== "forward") throw new TypeError(`not forwarded: ${action.action}`);
  return action.accepted;
}
