/** HEY-446: what each scope of the runs' slice used over the last 30 seconds */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB, hostSample, scopeSample } from "../samples.test.support.ts";
import { scopeWatch } from "./scope-use.ts";

const UNIT = "agent-org-run-HEY_1";
const SECOND_USEC = 1_000_000;

/** The cores a watch gives the one scope at each of `looks`: seconds on the clock, and CPU seconds counted by then, null when unread. */
function coresOver(looks: readonly (readonly [number, number | null])[]): (number | undefined)[] {
  const watch = scopeWatch();
  return looks.map(([at, used]) => watch(hostSample({ at: at * 1000, scopes: [scopeSample({ unit: UNIT, scope: "s", bytes: GB, cpuUsec: used === null ? null : used * SECOND_USEC })] })).scopes[0].cores);
}

test("HEY-446: a scope has no figure until it has been seen twice, then the CPU time it used over the wall time", () => {
  assert.deepEqual(coresOver([[0, 100], [5, 110], [10, 110]]), [undefined, 2, 1]);
});

test("HEY-446: only the last 30 seconds count", () => {
  assert.deepEqual(coresOver([[0, 0], [30, 300], [35, 300], [65, 300]]), [undefined, 10, 0, 0]);
});

test("HEY-446: a counter that goes down starts again, and one that cannot be read gives no figure", () => {
  assert.deepEqual(coresOver([[0, 100], [5, 3], [10, 8]]), [undefined, undefined, 1]);
  assert.deepEqual(coresOver([[0, 0], [5, null], [10, 20]]), [undefined, undefined, undefined]);
});

test("HEY-446: a scope that is gone is forgotten", () => {
  const watch = scopeWatch();
  const scopes = [scopeSample({ unit: UNIT, scope: "s", bytes: GB, cpuUsec: 0 })];
  watch(hostSample({ at: 0, scopes }));
  watch(hostSample({ at: 5000, scopes: [] }));
  assert.equal(watch(hostSample({ at: 10_000, scopes })).scopes[0].cores, undefined);
});

/** The throttled share a watch gives the scope at each of `looks`: seconds on the clock, then its periods and those throttled, or null for a look without the scope. */
function sharesOver(looks: readonly (readonly [number, number, number] | null)[]): (number | undefined)[] {
  const watch = scopeWatch();
  return looks.map((look, index) => {
    const [at, periods, throttled] = look ?? [index * 5, 0, 0];
    const scopes = look === null ? [] : [scopeSample({ unit: UNIT, scope: "s", bytes: GB, cpuUsec: at, periods, throttled })];
    return watch(hostSample({ at: at * 1000, scopes })).scopes[0]?.throttledShare;
  });
}

test("HEY-501: a scope's throttled share is that of the periods over the last 30 seconds", () => {
  assert.deepEqual(sharesOver([[0, 100, 100], [5, 150, 110], [10, 200, 110], [40, 250, 160]]), [undefined, 0.2, 0.1, 1]);
  assert.deepEqual(sharesOver([[0, 100, 10], [5, 100, 10]]), [undefined, 0]);
});

test("HEY-624: a period counter that restarted gives no share", () => {
  assert.deepEqual(sharesOver([[0, 1000, 500], [5, 40, 40]]), [undefined, undefined]);
});

test("HEY-624: a first reading with no period counters counts as none", () => {
  const watch = scopeWatch();
  const bare = scopeSample({ unit: UNIT, scope: "s", bytes: GB, cpuUsec: 1 });
  watch(hostSample({ at: 0, scopes: [bare] }));
  assert.equal(watch(hostSample({ at: 5000, scopes: [{ ...bare, cpuUsec: 2, periods: 50, throttled: 40 }] })).scopes[0]?.throttledShare, 0.8);
});

test("HEY-501: a scope born since the last look counts its first reading from nothing, and one of the first look does not", () => {
  assert.deepEqual(sharesOver([null, [5, 40, 30]]), [undefined, 0.75]);
  assert.deepEqual(sharesOver([[0, 40, 30]]), [undefined]);
  assert.deepEqual(sharesOver([[5, 40, 30]]), [undefined]);
});

test("HEY-501: a scope born with one period has a share and keeps what else it says, and one with no CPU controller has none", () => {
  const watch = scopeWatch();
  watch(hostSample({ at: 0, scopes: [] }));
  const born = scopeSample({ unit: UNIT, scope: "s", bytes: GB, cpuUsec: 1, periods: 1, throttled: 1 });
  const bare = scopeSample({ unit: UNIT, scope: "t", bytes: GB, cpuUsec: 1 });
  assert.deepEqual(watch(hostSample({ at: 5000, scopes: [born, bare] })).scopes, [{ ...born, throttledShare: 1 }, bare]);
});

test("HEY-501: a scope with more periods than have passed since the last look was only missed, and counts from its first reading", () => {
  assert.deepEqual(sharesOver([null, [5, 51, 51]]), [undefined, 1]);
  assert.deepEqual(sharesOver([null, [5, 52, 52]]), [undefined, undefined]);
});
