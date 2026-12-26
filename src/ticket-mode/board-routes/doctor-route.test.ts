// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the doctor is a stand-in; no child is started
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DoctorLine } from "../after-merge/observe.ts";
import { doctorRoute, sharedDoctor } from "./doctor-route.ts";
import type { DoctorRead } from "./doctor-route.types.ts";
import { mcpRoutes } from "./mcp-routes.ts";

const LINES: readonly DoctorLine[] = [{ name: "instance", ok: true, detail: "running", fix: null }, { name: "update lag", ok: false, detail: "behind", warning: true, fix: null }];

test("GET /api/doctor answers the lines, and a child that gave none is a 503 with its reason", async () => {
  assert.deepEqual(await doctorRoute(async () => ({ lines: LINES }), "GET", "/api/doctor"), [200, { lines: LINES }]);
  assert.deepEqual(await doctorRoute(async () => ({ failure: "spawn node ETIMEDOUT" }), "GET", "/api/doctor"), [503, { error: "the doctor did not run: spawn node ETIMEDOUT" }]);
  assert.equal(await doctorRoute(async () => ({ lines: LINES }), "POST", "/api/doctor"), undefined);
});

test("calls that overlap a running doctor wait for it, and a later call runs it again", async () => {
  let runs = 0;
  const runsOf = [Promise.withResolvers<DoctorRead>(), Promise.withResolvers<DoctorRead>()];
  const doctor = sharedDoctor(() => { runs += 1; return runsOf[runs - 1]!.promise; });
  const both = Promise.all([doctor(), doctor()]);
  runsOf[0]!.resolve({ lines: LINES });
  assert.deepEqual(await both, [{ lines: LINES }, { lines: LINES }]);
  assert.equal(runs, 1);
  const third = doctor();
  runsOf[1]!.resolve({ lines: [] });
  assert.deepEqual(await third, { lines: [] });
  assert.equal(runs, 2);
});

test("the board serves the doctor among the MCP routes, through the doctor it is given", async () => {
  const dependencies = { source: {} as never, now: () => 0, codeHost: {} as never, repositories: async () => [], doctor: async () => ({ lines: LINES }) };
  assert.deepEqual(await mcpRoutes(dependencies, { method: "GET", path: "/api/doctor", body: {} }), [200, { lines: LINES }]);
  assert.equal(await mcpRoutes(dependencies, { method: "GET", path: "/api/settings/keys", body: {} }), undefined, "a board given no settings deps serves no setting route");
});
