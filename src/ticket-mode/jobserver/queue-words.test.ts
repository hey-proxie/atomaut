// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the words are worked out from a host the test makes up
/** HEY-395: a queued ask is told what would let it start, and whether the runs now live rule it out */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { GB, hostSample } from "../host-pressure/samples.test.support.ts";
import type { Look } from "./index.types.ts";
import { UNIT_A } from "./desk.test.support.ts";
import type { Ledger } from "./index.types.ts";
import { queueWords } from "./queue-words.ts";
import type { QueuedAsk } from "./queue-words.types.ts";
import type { LookOptions } from "./queue-words.types.ts";

const ASKER = { unit: UNIT_A, pid: 1 };
const HEAVY = [{ service: "a", bytes: 2 * GB, recentBytes: 2 * GB }, { service: "b", bytes: 2 * GB, recentBytes: 2 * GB }];

/** 16 cores with `runs` live runs, one lease of `leased` jobs when that is above 0, and two heavy services when `services` says so. */
function lookOf({ runs, leased = 0, services = false }: LookOptions): Look {
  const ledger: Ledger = leased === 0 ? [] : [{ id: "l", unit: "other", name: "other", jobs: leased, memoryBytes: GB, pid: 9, at: 0, baselineBytes: 0 }];
  return { sample: hostSample({ services: services ? HEAVY : [] }), state: null, ledger, runCores: runs };
}

const LIVE = { runs: 4, services: true };
const STUCK = "this cannot start while the runs use what they use now: ask for 8 or fewer, or use --elastic";
const OF_LIVE = "5 of the 6 cores that live runs and services hold";

testEach<{ name: string; ask: QueuedAsk; look: Parameters<typeof lookOf>[0]; sentence: string; stuck: boolean }>("HEY-395: the words of a queued ask", [
  { name: "one that waits for another lease", ask: { jobs: 8 }, look: { runs: 2, leased: 8 }, sentence: "8 jobs need 4 of the 8 cores that leases hold; 4 can start now", stuck: false },
  { name: "one the live runs hold off", ask: { jobs: 13, minJobs: 13 }, look: LIVE, sentence: `13 jobs need ${OF_LIVE}; 8 can start now; ${STUCK}`, stuck: true },
  { name: "one that waits for both", ask: { jobs: 13, minJobs: 13 }, look: { ...LIVE, leased: 5 }, sentence: `13 jobs need ${OF_LIVE} and 5 of the 5 cores that leases hold; 3 can start now; ${STUCK}`, stuck: true },
  { name: "one that may start on half later", ask: { jobs: 13 }, look: LIVE, sentence: `13 jobs need ${OF_LIVE}; 8 can start now; it may start on 7 or more once it has waited 3 min`, stuck: false },
  { name: "one whose --min-jobs is under its jobs", ask: { jobs: 13, minJobs: 10 }, look: LIVE, sentence: `13 jobs (10 at least) need 2 of the 6 cores that live runs and services hold; 8 can start now; ${STUCK}`, stuck: true },
  { name: "an acquire, which has no --elastic", ask: { jobs: 13, minJobs: 13, detached: true }, look: LIVE, sentence: `13 jobs need ${OF_LIVE}; 8 can start now; this cannot start while the runs use what they use now: ask for 8 or fewer`, stuck: true },
  { name: "one job", ask: { jobs: 1 }, look: { runs: 0, leased: 14 }, sentence: "1 job needs 1 of the 14 cores that leases hold; 0 can start now", stuck: false },
  { name: "room for one job only", ask: { jobs: 5, minJobs: 5 }, look: { runs: 13 }, sentence: "5 jobs need 4 of the 13 cores that live runs and services hold; 1 can start now; this cannot start while the runs use what they use now: ask for 1, or use --elastic", stuck: true },
  { name: "runs that hold more than the cores less the reserve", ask: { jobs: 3, minJobs: 3 }, look: { runs: 16 }, sentence: "3 jobs need 5 of the 16 cores that live runs and services hold; 1 can start now; this cannot start while the runs use what they use now: ask for 1, or use --elastic", stuck: true },
], ({ ask, look, sentence, stuck }) => {
  const words = queueWords(ASKER, ask, lookOf(look));
  assert.equal(words?.sentence, sentence);
  assert.equal(words.stuck !== null, stuck);
});

test("HEY-395: a service that holds a lease is counted once, by its lease", () => {
  const look = lookOf({ runs: 4, leased: 4, services: true });
  const leased = { ...look, ledger: look.ledger.map((lease) => ({ ...lease, service: "a" })) };
  assert.equal(queueWords(ASKER, { jobs: 10, minJobs: 10 }, leased)?.sentence, "10 jobs need 1 of the 5 cores that live runs and services hold and 4 of the 4 cores that leases hold; 5 can start now; this cannot start while the runs use what they use now: ask for 9 or fewer, or use --elastic");
  assert.equal(queueWords(ASKER, { jobs: 9, minJobs: 9 }, leased)?.stuck, null);
});

test("HEY-395: an ask that memory cuts is counted on the jobs it fits, and one with --min-jobs on those", () => {
  const look = lookOf(LIVE);
  assert.equal(queueWords(ASKER, { jobs: 13, memoryJobs: 8 }, look), null);
  assert.equal(queueWords(ASKER, { jobs: 13, memoryJobs: 10 }, look)?.sentence, `13 jobs (10 fit in memory) need 2 of the 6 cores that live runs and services hold; 8 can start now; it may start on 7 or more once it has waited 3 min`);
  assert.equal(queueWords(ASKER, { jobs: 13, minJobs: 13, memoryJobs: 4 }, look)?.sentence, `13 jobs need ${OF_LIVE}; 8 can start now; ${STUCK}`);
});

test("HEY-395: an ask whose cores are there, and a host that cannot be read, have nothing to say", () => {
  assert.equal(queueWords(ASKER, { jobs: 8 }, lookOf({ runs: 2 })), null);
  assert.equal(queueWords(ASKER, { jobs: 13 }, { ...lookOf({ runs: 2 }), sample: { at: 0, unavailable: "no PSI", cores: 4, freeBytes: GB } }), null);
});
