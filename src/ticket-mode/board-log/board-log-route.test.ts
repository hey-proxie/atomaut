// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the log reader is a stand-in the test gives the route; nothing is run
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import type { BoardLogAsk, BoardLogRead } from "./board-log.types.ts";
import { LogReadFailure } from "./board-log.ts";
import { boardLogRoute, MAX_BACK_MS } from "./board-log-route.ts";
import { mcpRoutes } from "../board-routes/mcp-routes.ts";

const NOW = Date.UTC(2026, 11, 4, 21, 1, 10);
const EMPTY: BoardLogRead = { lines: [], unknownTimes: 0, source: "journalctl …", cut: null };

/**
 * The route over a reader that records each ask and answers `answer`, or throws it.
 * @param answer the log the reader answers with, or the error it throws
 */
function routeOver(answer: BoardLogRead | Error = EMPTY) {
  const asks: BoardLogAsk[] = [];
  const dependencies = { now: () => NOW, boardLog: async (ask: BoardLogAsk) => { asks.push(ask); if (Error.isError(answer)) throw answer; return answer; } };
  return { asks, get: (query: string) => boardLogRoute(dependencies, { method: "GET", path: "/api/board-log", body: {}, query: new URLSearchParams(query) }) };
}

testEach("a since or a kind the route cannot read is a 400 and reads nothing", [
  { name: "no since", query: "", error: "since must be a time in milliseconds since the epoch" },
  { name: "a since that is not a number", query: "since=1h", error: "since must be a time in milliseconds since the epoch" },
  { name: "a since more than 7 days back", query: `since=${NOW - MAX_BACK_MS - 1}`, error: "since may be at most 7 days back: read a later window" },
  { name: "a kind that is not one of the six", query: `since=${NOW}&kind=warn`, error: "kind must be one of fill, watchdog, reviewer, start, error, operator, not \"warn\"" },
], async ({ query, error }) => {
  const { asks, get } = routeOver();
  assert.deepEqual(await get(query), [400, { error }]);
  assert.deepEqual(asks, []);
});

test("a since and a kind are read and the reader's answer is the route's", async () => {
  const read: BoardLogRead = { ...EMPTY, lines: [{ at: NOW - 1000, unit: "instance", kinds: ["fill"], text: "fill: 4 queued, and the host's load is past its 16 cores" }] };
  const { asks, get } = routeOver(read);
  assert.deepEqual(await get(`since=${NOW - MAX_BACK_MS}&kind=fill`), [200, read]);
  assert.deepEqual(await get(`since=${NOW - 3_600_000}`), [200, read]);
  assert.deepEqual(asks, [{ sinceMs: NOW - MAX_BACK_MS, kind: "fill" }, { sinceMs: NOW - 3_600_000 }]);
});

test("a log that cannot be read is a 502 naming the command, never an empty log", async () => {
  const { get } = routeOver(new LogReadFailure("journalctl --user -u atomaut-instance.service: No journal files were found."));
  assert.deepEqual(await get(`since=${NOW}`), [502, { error: "the board's log could not be read: journalctl --user -u atomaut-instance.service: No journal files were found." }]);
});

test("the route answers only GET /api/board-log, and is one of the MCP routes", async () => {
  const { get } = routeOver();
  assert.equal(await boardLogRoute({ now: () => NOW }, { method: "POST", path: "/api/board-log", body: {}, query: new URLSearchParams() }), undefined);
  assert.equal(await boardLogRoute({ now: () => NOW }, { method: "GET", path: "/api/board-logs", body: {}, query: new URLSearchParams() }), undefined);
  assert.deepEqual(await get(`since=${NOW}`), [200, EMPTY]);
  const dependencies = { source: {} as never, now: () => NOW, codeHost: {} as never, repositories: async () => [], boardLog: async () => EMPTY };
  assert.deepEqual(await mcpRoutes(dependencies, { method: "GET", path: "/api/board-log", body: {}, query: new URLSearchParams(`since=${NOW}`) }), [200, EMPTY]);
});
