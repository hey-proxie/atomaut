/** HEY-446: the live runs hold the cores they use */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GB, hostSample, scopeSample } from "../../host-pressure/samples.test.support.ts";
import type { Lease } from "../index.types.ts";
import { runCores } from "./run-cores.ts";

const FIRST = "agent-org-run-HEY_1";
const SECOND = "agent-org-run-HEY_2";

const scope = (unit: string, name: string, cores?: number) => scopeSample({ unit, scope: name, bytes: GB, ...(cores !== undefined && { cores }) });
const lease = (over: Partial<Lease> = {}): Lease => ({ id: "l", unit: FIRST, name: "n", jobs: 4, memoryBytes: GB, pid: 2, at: 0, baselineBytes: 0, ...over });
const host = (...scopes: ReturnType<typeof scope>[]) => hostSample({ scopes });

test("HEY-446: quiet runs hold what they use together, to the nearest core and never under one while any is live", () => {
  const quiet = host(scope(FIRST, "a", 0.16), scope(SECOND, "b", 0.03));
  assert.equal(runCores([], quiet, 2), 1);
  const busier = host(scope(FIRST, "a", 1.2), scope(SECOND, "b", 0.4));
  assert.equal(runCores([], busier, 2), 2);
  assert.equal(runCores([], quiet, 0), 0);
  assert.equal(runCores([], host(), 0), 0);
});

test("HEY-446: a run with no figure yet, and a host that cannot be read, hold one core a run", () => {
  const [unseen, one] = [host(scope(FIRST, "a")), host(scope(FIRST, "a", 4))];
  assert.equal(runCores([], unseen, 3), 3);
  assert.equal(runCores([], one, 3), 6);
  assert.equal(runCores([], { at: 0, unavailable: "no PSI", cores: 8, freeBytes: GB }, 3), 3);
});

test("HEY-446: a command outside a lease counts, and a leased command's scope does not", () => {
  const scopes = host(scope(FIRST, "a", 0.1), scope(FIRST, `${FIRST}-cmd-1.scope`, 6));
  assert.equal(runCores([], scopes, 1), 6);
  assert.equal(runCores([lease({ scope: `${FIRST}-cmd-1.scope` })], scopes, 1), 1);
});

test("HEY-446: what a lease with no scope of its own holds is not counted twice, and never goes below nothing", () => {
  const scopes = host(scope(FIRST, "a", 6), scope(SECOND, "b", 1));
  assert.equal(runCores([lease()], scopes, 2), 3);
  assert.equal(runCores([lease({ jobs: 9 })], scopes, 2), 1);
});

test("HEY-501: what a part of a leased command's scope uses is the lease's, and another command's scope is still the run's", () => {
  const held = lease({ scope: `${FIRST}-cmd-9.scope` });
  const part = scope(FIRST, `${FIRST}-cmd-912-break-check.scope`, 4);
  const other = scope(FIRST, `${FIRST}-cmd-812-break-check.scope`, 3);
  const own = scope(FIRST, `${FIRST}-cmd-9.scope`, 0.1);
  assert.equal(runCores([held], host(own, part), 0), 0);
  assert.equal(runCores([held], host(part, other), 1), 3);
});
