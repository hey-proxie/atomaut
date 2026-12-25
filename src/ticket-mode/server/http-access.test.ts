/**
 * Tests of the board's HTTP access: the key every route needs, the refusals of a request without it, and the terminal pairing code.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { holdsKey } from "../server.ts";
import { KEY, board, overHttp, keyed } from "./board-fixture.ts";
import type { ErrorBody, InterventionsSummary } from "./http-access.types.ts";

/** A character that takes two bytes in UTF-8, so a header of the key's length can be more bytes than the key. */
const TWO_BYTE_CHARACTER = "\u{E9}";

async function assertRefusedWithoutKey(base: string, path: string) {
  const refused = await fetch(`${base}${path}`);
  assert.equal(refused.status, 401, path);
  assert.equal(refused.headers.get("content-type"), "application/json");
  const body = await refused.json() as ErrorBody;
  assert.match(body.error, /an atomaut instance, which serves no page and answers only to its key: open the board with atomaut ticket:ui/);
}

async function assertNotFoundWithKey(base: string, method: string, path: string) {
  const answer = await fetch(`${base}${path}`, { method, headers: keyed });
  assert.equal(answer.status, 404, `${method} ${path}`);
  assert.equal(answer.headers.get("content-type"), "application/json");
}

test("over HTTP: the instance serves no page and no pairing: a request without its key is refused, and with it the page's paths are not found", async () => {
  await overHttp(async (base) => {
    for (const path of ["/", "/board-view.js", "/api/queue"]) await assertRefusedWithoutKey(base, path);
    for (const [method, path] of [["GET", "/"], ["GET", "/board-view.js"], ["POST", "/api/pair-code"], ["POST", "/pair"], ["GET", "/api/connections"]]) await assertNotFoundWithKey(base, method, path);
    const queue = await fetch(`${base}/api/queue`, { headers: keyed });
    assert.equal(queue.status, 200);
  });
});

test("over HTTP: a browser's session cookie opens nothing on the instance", async () => {
  await overHttp(async (base) => {
    const withSession = await fetch(`${base}/api/queue`, { headers: { cookie: `ticket_session=${"s".repeat(48)}` } });
    assert.equal(withSession.status, 401);
    const withKey = await fetch(`${base}/api/queue`, { headers: { cookie: `ticket_session=${KEY}` } });
    assert.equal(withKey.status, 401, "not even the key as a cookie");
  });
});

test("the instance is paired by its key in the header alone, compared whole", () => {
  assert.equal(holdsKey({ headers: { "x-ticket-token": KEY } }, KEY), true);
  assert.equal(holdsKey({ headers: { "x-ticket-token": "wrong" } }, KEY), false);
  assert.equal(holdsKey({ headers: { "x-ticket-token": `${"a".repeat(47)}${TWO_BYTE_CHARACTER}` } }, KEY), false, "a header of the key's length but more bytes is refused, not thrown");
  assert.equal(holdsKey({ headers: {} }, KEY), false);
});

test("A11-257: over HTTP, recording a fix needs the board's key as every other POST does", async () => {
  await overHttp(async (base) => {
    const unkeyed = await fetch(`${base}/api/interventions`, { method: "POST", body: JSON.stringify({ what: "x" }) });
    assert.equal(unkeyed.status, 401);
    const recorded = await fetch(`${base}/api/interventions`, { method: "POST", headers: keyed, body: JSON.stringify({ what: "x" }) });
    assert.equal(recorded.status, 200);
    const listed = await fetch(`${base}/api/interventions`, { headers: keyed });
    assert.equal((await listed.json() as InterventionsSummary).today, 1);
  });
});

test("over HTTP: a body that is not JSON is a 400, and the instance keeps answering", async () => {
  await overHttp(async (base) => {
    const bad = await fetch(`${base}/api/paused`, { method: "POST", headers: keyed, body: "{" });
    assert.equal(bad.status, 400);
    const queue = await fetch(`${base}/api/queue`, { headers: keyed });
    assert.equal(queue.status, 200);
  });
});

test("over HTTP: a request body over 64 KB is refused, even with the key", async () => {
  await overHttp(async (base) => {
    const big = await fetch(`${base}/api/queue`, { method: "POST", headers: keyed, body: JSON.stringify({ keys: ["x".repeat(70_000)] }) });
    assert.equal(big.status, 400);
    const body = await big.json() as ErrorBody;
    assert.match(body.error, /over 65536 bytes/);
  });
});

test("the instance mints a worker terminal's code for its key only, and says why there is none when the terminal is not set", async () => {
  await overHttp(async (base) => {
    const wrong = await fetch(`${base}/api/terminal-pair`, { method: "POST", headers: { "x-ticket-token": "b".repeat(48) } });
    assert.equal(wrong.status, 401, "a request without the key is refused");
    const minted = await fetch(`${base}/api/terminal-pair`, { method: "POST", headers: { "x-ticket-token": KEY } });
    assert.deepEqual(await minted.json(), { code: "123456" });
  }, { mintTerminal: async () => ({ code: "123456" }) });
  const unset = board();
  assert.deepEqual(await unset.api("POST", "/api/terminal-pair", { body: {} }), [200, { code: null, note: "tickets.terminal is not set" }]);
});
