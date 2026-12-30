/** HEY-526: the rounds that wait for CPU, which the desk calls cores back for */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB, hostSample } from "../../host-pressure/samples.test.support.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { waitingStarts } from "./waiting-starts.ts";

const ON_LOAD = { wait: "waits for CPU", brief: "needs 1 core", on: "load" };

/** A queued round on an open pull request that waits for CPU, under `key`, with `over` changing it. */
const round = (key: string, over: Record<string, unknown> = {}): Entry =>
  ({ phase: "queued", ticket: { key, description: "", labels: [] }, review: [{ url: "https://github.com/me/atomaut/pull/1" }], fitWait: ON_LOAD, ...over }) as unknown as Entry;

const startsOf = (entries: Entry[], peaks = {}, sample = hostSample()) => waitingStarts({ queue: { entries } as unknown as Queue, clones: [], plans: false }, peaks, sample);

test("HEY-526: a round that waits for CPU is counted, with admission's figure for its cores", () => {
  assert.deepEqual(startsOf([round("A-1")]), [{ key: "A-1", jobs: 1 }]);
  const peaks = { "run:round:unknown": [1, 2, 3].map((at) => ({ memoryBytes: GB, cores: 2.5, at })) };
  assert.deepEqual(startsOf([round("A-1")], peaks), [{ key: "A-1", jobs: 3 }]);
});

test("HEY-526: a worker, a talk session, a round with no wait, one that waits for memory or gives way, and a running one are not counted", () => {
  const others = [
    round("A-1", { review: undefined }),
    round("A-2", { talk: true }),
    round("A-3", { fitWait: undefined }),
    round("A-4", { fitWait: { ...ON_LOAD, on: "memory" } }),
    round("A-5", { fitWait: { ...ON_LOAD, givesWay: true } }),
    round("A-6", { phase: "running" }),
  ];
  assert.deepEqual(startsOf(others), []);
});

test("HEY-526: a batch is counted once, and nothing on a host that cannot be read", () => {
  assert.equal(startsOf([round("A-1", { batch: "b" }), round("A-2", { batch: "b" })]).length, 1);
  assert.deepEqual(startsOf([round("A-1")], {}, { at: 0, unavailable: "no", cores: 1, freeBytes: 0 } as never), []);
});

test("HEY-526: two rounds are two, each by what its repository's rounds took", () => {
  const ticket = { key: "A-1", description: "", projectSummary: "github.com/me/atomaut", labels: [] };
  const peaks = { "run:round:atomaut": [1, 2, 3].map((at) => ({ memoryBytes: GB, cores: 2.5, at })) };
  const source = { queue: { entries: [round("A-1", { ticket }), round("A-2")] } as unknown as Queue, clones: ["atomaut"], plans: false };
  assert.deepEqual(waitingStarts(source, peaks, hostSample()), [{ key: "A-1", jobs: 3 }, { key: "A-2", jobs: 1 }]);
});
