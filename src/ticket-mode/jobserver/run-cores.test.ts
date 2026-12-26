// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure arithmetic
/** HEY-446: the live runs hold the cores they use */
import assert from "node:assert/strict";
import { test } from "node:test";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import type { Lease } from "./index.types.ts";
import { runCores } from "./run-cores.ts";

const A = "agent-org-run-HEY_1";
const B = "agent-org-run-HEY_2";

const scope = (unit: string, name: string, cores?: number) => scopeSample({ unit, scope: name, bytes: GB, ...(cores === undefined ? {} : { cores }) });
const lease = (over: Partial<Lease> = {}): Lease => ({ id: "l", unit: A, name: "n", jobs: 4, memoryBytes: GB, pid: 2, at: 0, baselineBytes: 0, ...over });
const host = (...scopes: ReturnType<typeof scope>[]) => hostSample({ scopes });

test("HEY-446: quiet runs hold what they use together, to the nearest core and never under one while any is live", () => {
  const quiet = host(scope(A, "a", 0.16), scope(B, "b", 0.03));
  assert.equal(runCores([], quiet, 2), 1);
  assert.equal(runCores([], host(scope(A, "a", 1.2), scope(B, "b", 0.4)), 2), 2);
  assert.equal(runCores([], quiet, 0), 0);
  assert.equal(runCores([], host(), 0), 0);
});

test("HEY-446: a run with no figure yet, and a host that cannot be read, hold one core a run", () => {
  assert.equal(runCores([], host(scope(A, "a")), 3), 3);
  assert.equal(runCores([], host(scope(A, "a", 4)), 3), 6);
  assert.equal(runCores([], { at: 0, unavailable: "no PSI", cores: 8, freeBytes: GB }, 3), 3);
});

test("HEY-446: a command outside a lease counts, and a leased command's scope does not", () => {
  const scopes = host(scope(A, "a", 0.1), scope(A, `${A}-cmd-1.scope`, 6));
  assert.equal(runCores([], scopes, 1), 6);
  assert.equal(runCores([lease({ scope: `${A}-cmd-1.scope` })], scopes, 1), 1);
});

test("HEY-446: what a lease with no scope of its own holds is not counted twice, and never goes below nothing", () => {
  const scopes = host(scope(A, "a", 6), scope(B, "b", 1));
  assert.equal(runCores([lease()], scopes, 2), 3);
  assert.equal(runCores([lease({ jobs: 9 })], scopes, 2), 1);
});
