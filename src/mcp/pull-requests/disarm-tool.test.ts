/**
 * HEY-368: disarm asks the board's route to take a pull request out of the merge queue, and says where it was
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { mcpRoutes } from "../../ticket-mode/board-routes/mcp-routes.ts";
import type { Queue } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { boardClientOf } from "../board/board-client.ts";
import { disarmTools } from "./disarm-tool.ts";
import { fakeBoard, serveFakeBoard } from "../board/fake-board.test.support.ts";
import type { Routes } from "../board/fake-board.test.support.types.ts";
import { fieldOf } from "../field-of.test.support.ts";
import type { Closable, RequiredSchema, Run, SchemaCarrier } from "./arm-tool.test.types.ts";

const KEY = "k".repeat(48);
const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const URL = "https://github.com/a11ign/lab/pull/7";
const HEAD = "2".repeat(40);
const ROUTE = 'POST /api/pulls/disarm';
const CHECKS = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", required: true, detailsUrl: null }];
const CHECKS_SAID = "checks: 1 green, 0 red, 0 pending; required red: none";
const DISARMED = { url: URL, head: HEAD, queued: true, armed: true, place: 3, checks: CHECKS, why: null, approved: true };
const HELD = "Auto-merge is off and hold:board is on until it is armed again with arm";

/**
 * The arguments a tool requires, as its input schema names them.
 * @param tool the registered tool, whose schema is read
 */
const requiredOf = (tool: SchemaCarrier): string[] => (tool.inputSchema as RequiredSchema).required;

/** `disarm` over a fake board with `routes`, called with `toolArguments`: its answer and the calls it sent. */
async function disarm(toolArguments: Record<string, unknown>, routes: Routes) {
  const board = fakeBoard(routes);
  const [tool] = disarmTools({ board });
  return { ...(await tool.call(toolArguments)), calls: board.calls };
}

testEach("HEY-368: disarm refuses without confirm: true, or with a malformed argument, sending nothing", [
  { name: "no confirm", toolArguments: { pull: "lab#7" }, said: /^refused: taking lab#7 out of the merge queue needs confirm: true/ },
  { name: "no pull", toolArguments: { confirm: true }, said: /^pull must be a non-empty string$/ },
  { name: "why not text", toolArguments: { pull: "lab#7", why: 1, confirm: true }, said: /^why must be a string$/ },
], async ({ toolArguments, said }) => {
  const answer = await disarm(toolArguments, { [ROUTE]: DISARMED });
  assert.match(answer.text, said);
  assert.deepEqual([answer.isError, answer.calls], [true, []]);
});

test("HEY-368: disarm sends why, who and confirm", async () => {
  const answer = await disarm({ pull: "lab#7", why: "a fix", who: "Dan", confirm: true }, { [ROUTE]: DISARMED });
  assert.deepEqual(answer.calls, [{ method: "POST", path: "/api/pulls/disarm", body: { pull: "lab#7", why: "a fix", who: "Dan", confirm: true } }]);
});

testEach("HEY-368: disarm says where the pull request was and what became of why", [
  { name: "queued, no run", route: DISARMED, why: undefined, said: `taken out of the merge queue, where it was at place 3; ${CHECKS_SAID}. ${HELD}` },
  { name: "place not reported", route: { ...DISARMED, place: null }, why: undefined, said: `taken out of the merge queue, where it was (place not reported); ${CHECKS_SAID}. ${HELD}` },
  { name: "armed only", route: { ...DISARMED, queued: false, place: null }, why: undefined, said: `auto-merge was on and it was not in the merge queue; ${CHECKS_SAID}. ${HELD}` },
  { name: "neither, the hold made again", route: { ...DISARMED, queued: false, armed: false }, why: undefined, said: `it was neither queued nor armed, and the hold is made again; ${CHECKS_SAID}. ${HELD}` },
  { name: "why with no run", route: DISARMED, why: "x", said: `taken out of the merge queue, where it was at place 3; ${CHECKS_SAID}. ${HELD}. No run owns it, so why was not recorded` },
  { name: "why not recorded", route: { ...DISARMED, why: { key: "A11-1", notRecorded: "busy" } }, why: "x", said: `taken out of the merge queue, where it was at place 3; ${CHECKS_SAID}. ${HELD}. Why was NOT recorded in A11-1's Decisions: busy` },
], async ({ route, why, said }) => {
  const answer = await disarm({ pull: "lab#7", confirm: true, ...(why === undefined ? {} : { why }) }, { [ROUTE]: route });
  assert.equal(answer.text, `${URL} at 2222222: ${said}`);
});

test("HEY-368: one already disarmed is said so, and the route's refusal is answered unchanged", async () => {
  assert.equal(await fieldOf(disarm({ pull: "lab#7", confirm: true }, { [ROUTE]: { url: URL, already: true } }), "text"), `${URL} is already out of the merge queue and held by disarm: nothing was changed`);
  const refused = await disarm({ pull: "lab#7", confirm: true }, { [ROUTE]: () => [409, { error: "refused: it merged" }] });
  assert.deepEqual([refused.text, refused.isError], ["refused: it merged", true]);
});

test("HEY-368: disarm changes state on the host, and requires pull and confirm", () => {
  const [tool] = disarmTools({ board: fakeBoard({}) });
  assert.deepEqual([tool.name, tool.annotations?.readOnlyHint, tool.annotations?.destructiveHint, tool.annotations?.openWorldHint], ["disarm", false, true, true]);
  assert.deepEqual(requiredOf(tool), ["pull", "confirm"]);
});

/** What `run` answers, with `board` closed after it. */
async function closingAfter<T>(board: Closable, run: Run<T>): Promise<T> {
  try {
    return await run();
  } finally {
    await board.close();
  }
}

test("HEY-368 acceptance: disarm goes MCP to HTTP to the board's route to the fake GitHub and the fake tracker: the hold made, the place and checks said, why recorded", async () => {
  const tracker = createFakeTracker([fakeTicket("A11-9", { description: "Stuck.\n" })]);
  const host = createFakeCodeHost();
  host.seedPull("a11ign/lab", 7, { head: HEAD, record: { merge: { mergeable: "mergeable", mergeState: "CLEAN", reviewDecision: "approved", armed: true, queued: true, queuePosition: 2 }, checks: CHECKS, reviews: [] } });
  const queue = { entries: [{ ticket: { key: "A11-9" }, phase: "finished", review: [{ repo: "lab", url: URL }] }] } as unknown as Queue;
  const dependencies = { source: tracker, now: () => NOW, codeHost: host, repositories: async () => ["a11ign/lab"], stateDir: temporaryDirectory("disarm-acceptance-"), queue: () => queue };
  const served = await serveFakeBoard({ [ROUTE]: async (body) => (await mcpRoutes(dependencies, { method: "POST", path: ROUTE.slice(5), body })) ?? [404, { error: "no route" }] }, KEY);
  const [tool] = disarmTools({ board: boardClientOf(served.port, KEY) });
  const answer = await closingAfter(served, () => tool.call({ pull: "lab#7", why: "to push a correction", confirm: true }));
  assert.deepEqual(answer, { text: `${URL} at 2222222: taken out of the merge queue, where it was at place 2; ${CHECKS_SAID}. ${HELD}. Whether an earlier approval covers this head could not be read. Why is recorded in A11-9's Decisions under "## Decisions (Fake Person, 2026-12-05)"` });
  assert.ok(host.calls.includes(`holdFromQueue ${URL} true`));
  const tracked = await tracker.read("A11-9");
  assert.match(tracked?.description ?? "", /to push a correction/);
});

testEach("HEY-468: disarm says when no approval covers the head, or that it could not be read", [
  { name: "none", approved: false, said: ". No approval covers this head, so it could not have merged as it is; it is still reviewed while it is held" },
  { name: "unread", approved: null, said: ". Whether an earlier approval covers this head could not be read" },
  { name: "covered", approved: true, said: "" },
], async ({ approved, said }) => {
  const answer = await disarm({ pull: "lab#7", confirm: true }, { [ROUTE]: { ...DISARMED, approved } });
  assert.equal(answer.text, `${URL} at 2222222: taken out of the merge queue, where it was at place 3; ${CHECKS_SAID}. ${HELD}${said}`);
});
