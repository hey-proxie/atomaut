/** HEY-477: each run's scope and each leased command's scope is held to its share and an equal part of the cores no lease holds */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { ScopeSample } from "../host-pressure/sample.types.ts";
import { hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import type { Lease } from "../jobserver/index.types.ts";
import { cpuLimits } from "./limits.ts";

const RUN = "agent-org-run-HEY_1";
const OTHER = "agent-org-run-HEY_2";
const HOG = `${RUN}-cmd-1.scope`;
const BOOKED = `${OTHER}-cmd-2.scope`;
const OWN = `${RUN}-100.scope`;

/** The scope `name` that uses `cores`. */
const scope = (name: string, cores?: number): ScopeSample =>
  scopeSample({ unit: name.split("-", 4).join("-"), scope: name, bytes: 1, ...(cores !== undefined && { cores }) });

/** The limit of a quiet command of 1 job beside one of 3, with `own`, a run's own scope. */
const limitOfQuiet = (own: ScopeSample): number | null => present(limits([lease(HOG, 1), lease(BOOKED, 3)], [scope(HOG, 0), own])[HOG], "the CPU limit of the quiet hog command");

/** The limit of an elastic command once its lease holds `jobs`, on a host where nothing is free. */
const limitAt = (jobs: number): number | null => present(limits([lease(HOG, jobs), lease(BOOKED, 3)], [scope(HOG, jobs), scope(BOOKED, 3)], 1)[HOG], "the CPU limit of the elastic hog command");

/** A lease of `jobs` whose command is in `name`, or, for an empty name, a lease of the run with no scope. */
const lease = (name: string, jobs: number): Lease =>
  ({ id: name, unit: name === "" ? RUN : name.split("-", 4).join("-"), name: "work", jobs, memoryBytes: 1, pid: 1, at: 0, baselineBytes: 0, ...(name !== "" && { scope: name }) });

/** The limit of each of `scopes` on a host of 16 cores, with the ledger `leases` and `waiting` asks. */
function limits(leases: Lease[], scopes: ScopeSample[], waiting = 0): Record<string, number | null> {
  const sample = hostSample({ scopes });
  return Object.fromEntries(cpuLimits({ leases, waiting, sample, now: 60_000 }).map((each) => [each.scope, each.cores]));
}

test("HEY-477: leases that fill the host give a hog with a budget of 1 and the booked work their shares exactly", () => {
  assert.deepEqual(limits([lease(HOG, 1), lease(BOOKED, 15)], [scope(HOG, 1), scope(BOOKED, 0)]), { [HOG]: 1, [BOOKED]: 15 });
});

test("HEY-477: an idle host gives a lone command no limit", () => {
  assert.deepEqual(limits([lease(HOG, 1)], [scope(HOG, 1)]), { [HOG]: null });
});

test("HEY-477: two commands that use their shares divide what is free, and a quiet one does not count among them", () => {
  const third = `${OTHER}-cmd-3.scope`;
  const leases = [lease(HOG, 2), lease(BOOKED, 2), lease(third, 2)];
  assert.deepEqual(limits(leases, [scope(HOG, 1.6), scope(BOOKED, 1.6), scope(third, 1.5)]), { [HOG]: 7, [BOOKED]: 7, [third]: 7 });
});

test("HEY-477: a command not yet measured does not count among those that divide what is free", () => {
  assert.deepEqual(limits([lease(HOG, 1), lease(BOOKED, 1)], [scope(HOG, 1), scope(BOOKED)]), { [HOG]: 15, [BOOKED]: 15 });
});

test("HEY-477: while an ask waits for a lease nothing is free", () => {
  assert.deepEqual(limits([lease(HOG, 1), lease(BOOKED, 3)], [scope(HOG, 1), scope(BOOKED, 0)], 1), { [HOG]: 1, [BOOKED]: 3 });
});

test("HEY-477: a booked lease keeps its cores while its command is quiet", () => {
  assert.equal(limits([lease(HOG, 1), lease(BOOKED, 8)], [scope(HOG, 1), scope(BOOKED, 0)])[HOG], 8);
});

test("HEY-477: a bare command, in its run's own scope, is held to 1 core on a full host", () => {
  assert.deepEqual(limits([lease(BOOKED, 16)], [scope(OWN, 16), scope(BOOKED, 3)]), { [OWN]: 1, [BOOKED]: null });
});

test("HEY-477: what a run's own scope uses, up to 1 core, is not free, and one not yet measured is counted as 1", () => {
  assert.deepEqual([0, 0.5, 5, undefined].map((used) => limitOfQuiet(scope(OWN, used))), [13, 12, 12, 12]);
});

test("HEY-477: a lease with no scope of its own raises its run's share", () => {
  assert.deepEqual(limits([lease("", 4), lease(BOOKED, 12)], [scope(OWN, 4)]), { [OWN]: 4 });
});

test("HEY-477: a command's scope that no lease names is left as it is", () => {
  assert.deepEqual(limits([lease(BOOKED, 16)], [scope(HOG, 1), scope(`${RUN}-cmd-9-break-check.scope`, 1)]), {});
});

test("HEY-477: an elastic lease that grew or shrank changes its limit", () => {
  assert.deepEqual([limitAt(2), limitAt(9), limitAt(4)], [2, 9, 4]);
});

test("HEY-477: a lease that holds no job still leaves its command 1 core", () => {
  assert.equal(limits([lease(HOG, 0), lease(BOOKED, 16)], [scope(HOG, 0)])[HOG], 1);
});

test("HEY-528: a wide lease's quota is left alone for its first 10 seconds, and no other lease's", () => {
  const wide = { ...lease(HOG, 1), at: 50_001, elastic: { startedJobs: 1, perJobBytes: 1, workers: 6 } };
  const young = { ...lease(BOOKED, 3), at: 50_001 };
  const scopes = [scope(HOG, 1), scope(BOOKED, 3)];
  const limited = (first: typeof wide): string[] => Object.keys(limits([first, young], scopes));
  assert.deepEqual(limited(wide), [BOOKED]);
  assert.deepEqual(limited({ ...wide, at: 50_000 }), [HOG, BOOKED]);
});

test("HEY-528: with cores called back nothing is free, so a lease's scope is held to its cores", () => {
  assert.deepEqual(limits([lease(HOG, 3)], [scope(HOG, 3)], 1), { [HOG]: 3 });
});

test("HEY-541: a lease that gave its cores back holds its scope to them while another ask waits", () => {
  assert.equal(limits([{ ...lease(HOG, 2), mostJobs: 12, coresUsed: { jobs: 2, gaveBack: { of: 12, used: 1 } } }], [scope(HOG, 1)], 1)[HOG], 2);
});

const BARE = `${RUN}-bare-100.scope`;

test("HEY-676: a run's bare scope is held as its own scope was, and the agent's scope beside it to 4 cores", () => {
  assert.deepEqual(limits([lease(BOOKED, 16)], [scope(OWN, 1), scope(BARE, 3), scope(BOOKED, 3)]), { [OWN]: 4, [BARE]: 1, [BOOKED]: null });
  assert.equal(limits([lease("", 3), lease(BOOKED, 13)], [scope(OWN, 1), scope(BARE, 3)])[BARE], 3, "the jobs of a lease with no scope are the bare scope's");
});

test("HEY-676: on a host of 4 cores the agent's scope has no limit", () => {
  const sample = hostSample({ cores: 4, scopes: [scope(OWN, 1), scope(BARE, 1)] });
  assert.deepEqual(cpuLimits({ leases: [], waiting: 1, sample, now: 60_000 }).find(({ scope: name }) => name === OWN), { scope: OWN, cores: null });
});

test("HEY-676: a run scope whose bare scope is not in the sample, or is an earlier run's, gets the limit it had", () => {
  assert.deepEqual(limits([lease(BOOKED, 16)], [scope(OWN, 16)]), { [OWN]: 1 });
  const left = `${RUN}-bare-90.scope`;
  assert.deepEqual(limits([lease(BOOKED, 16)], [scope(OWN, 16), scope(left, 0)]), { [OWN]: 1, [left]: 1 });
});

test("HEY-676: what a run's agent and bare commands use is counted once, up to 1 core, against what is free", () => {
  const used: [number | undefined, number | undefined][] = [[0.1, 0.2], [0.6, 0.6], [0, undefined], [undefined, 0]];
  assert.deepEqual(used.map(([agent, bare]) => limits([lease(HOG, 1), lease(BOOKED, 3)], [scope(HOG, 1), scope(BOOKED, 0), scope(OWN, agent), scope(BARE, bare)])[HOG]), [12, 12, 12, 12]);
  assert.equal(limits([lease(HOG, 1), lease(BOOKED, 3)], [scope(HOG, 1), scope(BOOKED, 0), scope(OWN, 0), scope(BARE, 0)])[HOG], 13);
});

test("HEY-676: a review's scope, which holds its agent and its commands, gets its share and 1 core", () => {
  const review = "agent-org-run-reviewer_7-100.scope";
  assert.deepEqual(limits([lease(BOOKED, 16)], [scope(review, 2)]), { [review]: 2 });
});
