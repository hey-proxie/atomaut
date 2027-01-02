/**
 * HEY-675: the board's own API answers triage with the held filings when asked, and still answers the other filing routes
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { FilingsView } from "../board-filing/route.types.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import type { BoardDependencies } from "./board-types.types.ts";

const NOTHING = (): void => {};

/** The API of a board whose triage is on with a goal, and that has never run it. */
function api() {
  const directory = temporaryDirectory("route-table-triage-");
  const settings = parseTicketSettings({
    clones: { "agent-org": "/r/agent-org" }, stateDir: join(directory, "state"), worktreeRoot: join(directory, "worktrees"),
    tickets: { port: 4747, triage: { enabled: true, goal: "Be right." } },
  });
  const pool = { tick: async () => {}, stopWriterRun: NOTHING, reconcile: async () => {} };
  const dependencies = { settings, source: createFakeTracker([]), key: "a".repeat(48), queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), pool, now: () => 7 };
  return createBoard(dependencies as unknown as BoardDependencies).api;
}

test("HEY-675: GET /api/filings answers triage beside the counts when asked with triage=1, and not otherwise", async () => {
  const call = api();
  const [asked, withTriage] = await call("GET", "/api/filings", { body: {}, query: new URLSearchParams("state=held&triage=1") }) as [number, FilingsView];
  const [plain, without] = await call("GET", "/api/filings", { body: {}, query: new URLSearchParams("state=held") }) as [number, FilingsView];
  assert.deepEqual([asked, withTriage.triage?.state, plain, without.state, without.triage], [200, "on", 200, "held", undefined]);
});

test("HEY-675: the route that opens a closed note again is still answered", async () => {
  const [status] = await api()("POST", "/api/filings/reopen", { body: { id: "found:A11-1:aa" } });
  assert.equal(status, 400);
});
