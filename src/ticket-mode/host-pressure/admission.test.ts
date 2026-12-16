// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the host is made up in memory; nothing is spawned
/** HEY-143: a start is admitted when its kind's expected peak fits the live free memory and CPU tokens, and else waits with why */
import assert from "node:assert/strict";
import { test } from "node:test";
import { admit, type Candidate, type HostView, type UnderWay } from "./admission.ts";
import type { Peaks } from "./peaks.ts";
import { GB, hostSample, scopeSample } from "./samples.test.support.ts";
import type { Sample } from "./sample.ts";

const WORKER: Candidate = { role: "worker", keys: ["run:worker:a/"] };
const BUSY: UnderWay = { runs: 1, claims: [] };

/** Five worker runs that each took 5 GB and half a core. */
const HEAVY: Peaks = { "run:worker:a/": Array.from({ length: 5 }, (_, at) => ({ memoryBytes: 5 * GB, cores: 0.5, at })) };

const view = (over: Readonly<{ sample?: Sample; peaks?: Peaks; ledger?: HostView["ledger"]; state?: HostView["state"] }> = {}): HostView =>
  ({ sample: hostSample(), state: { state: "calm", why: "nothing stalls", quiet: 0 }, ledger: [], peaks: {}, ...over });

const waitOf = (answer: ReturnType<typeof admit>): string => ("wait" in answer ? answer.wait : "");

test("HEY-143: a start that fits claims its kind's expected peak, or its role's default when none was measured", () => {
  assert.deepEqual(admit(WORKER, view({ peaks: HEAVY }), BUSY), { start: true, claim: { memoryBytes: 6 * GB, tokens: 1 } });
  assert.deepEqual(admit(WORKER, view(), BUSY), { start: true, claim: { memoryBytes: 1.5 * GB, tokens: 1 } });
  assert.deepEqual(admit({ role: "reviewer", keys: ["run:reviewer:a/"] }, view(), BUSY), { start: true, claim: { memoryBytes: GB, tokens: 1 } });
});

test("HEY-143: a start past the free memory waits, saying what it needs, where the figure is from and what is free", () => {
  const short = view({ peaks: HEAVY, sample: hostSample({ availableBytes: 4.1 * GB }) });
  assert.deepEqual(admit(WORKER, short, BUSY), { wait: "waits for memory: needs about 6.0 GB (learnt from the last 5 worker runs), 4.1 GB free", brief: "needs 6.0 GB" });
  assert.equal(waitOf(admit(WORKER, view({ sample: hostSample({ availableBytes: GB }) }), BUSY)), "waits for memory: needs about 1.5 GB (assumed: no worker run of its kind has been measured), 1.0 GB free");
});

test("HEY-143: what the leases reserve and what earlier starts claim is not free", () => {
  const host = view({ peaks: HEAVY, sample: hostSample({ availableBytes: 10 * GB }) });
  assert.ok("start" in admit(WORKER, host, BUSY));
  assert.match(waitOf(admit(WORKER, host, { runs: 1, claims: [{ memoryBytes: 6 * GB, tokens: 1, at: 0 }] })), /^waits for memory: .*, 4\.0 GB free$/);
  const lease = { id: "l", unit: null, name: "test", jobs: 1, memoryBytes: 6 * GB, pid: 1, at: 0, baselineBytes: 0 };
  assert.match(waitOf(admit(WORKER, { ...host, ledger: [lease] }, BUSY)), /^waits for memory: .*, 4\.0 GB free$/);
});

test("HEY-143: a start waits for a CPU token when every core is held", () => {
  const host = view({ sample: hostSample({ cores: 2 }) });
  assert.ok("start" in admit(WORKER, host, { runs: 1, claims: [] }));
  assert.deepEqual(admit(WORKER, host, { runs: 2, claims: [] }), { wait: "waits for CPU: needs 1 core (assumed: no worker run of its kind has been measured), 0 free", brief: "needs 1 core" });
});

test("HEY-143: nothing starts on a host under pressure, and a host that cannot be read holds nothing back", () => {
  const pressed = view({ state: { state: "pressure", why: "memory some 12.0%", quiet: 0 } });
  assert.deepEqual(admit(WORKER, pressed, { runs: 0, claims: [] }), { wait: "waits while the host is under pressure (memory some 12.0%)", brief: "host under pressure" });
  assert.ok("start" in admit(WORKER, view({ sample: { at: 0, unavailable: "no PSI", cores: 1, freeBytes: 0 }, state: null }), BUSY));
});

test("HEY-143: a board with nothing under way starts one, whatever its kind has taken: waiting could then never end", () => {
  const small = view({ peaks: HEAVY, sample: hostSample({ availableBytes: 2 * GB, cores: 1 }) });
  assert.deepEqual(admit(WORKER, small, { runs: 0, claims: [] }), { start: true, claim: { memoryBytes: 2 * GB, tokens: 1 } });
  assert.match(waitOf(admit(WORKER, small, { runs: 0, claims: [{ memoryBytes: GB, tokens: 0, at: 0 }] })), /^waits for memory/);
});

test("HEY-143: a reviewer is never started past what is free, and a running one is something under way", () => {
  const small = view({ peaks: HEAVY, sample: hostSample({ availableBytes: 0.5 * GB }) });
  assert.match(waitOf(admit({ role: "reviewer", keys: ["run:reviewer:a/"] }, small, { runs: 0, claims: [] })), /^waits for memory/);
  const reviewing = view({ peaks: HEAVY, sample: hostSample({ availableBytes: 2 * GB, scopes: [scopeSample({ unit: "agent-org-run-reviewer_a_1", scope: "r.scope", bytes: GB })] }) });
  assert.match(waitOf(admit(WORKER, reviewing, { runs: 0, claims: [] })), /^waits for memory/);
});
