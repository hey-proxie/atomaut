// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the instance is a real `createBoard` on 127.0.0.1 with Linear and the pool injected; ssh is a fake runner
import { test } from "node:test";
import assert from "node:assert/strict";
import { pairedBy } from "./ui-server.ts";
import { builtUi, pairedCookie, pairWith, ui, WORK, type Served } from "./ui-server/ui-server-fixture.ts";
import type { ErrorAnswer } from "./board-server/secret-route.types.ts";
import type { PairCodeAnswer } from "./ui-server.types.ts";
import type { Closable } from "./ui-server.types.ts";

/**
 * A served board that is closed when the scope that holds it ends, however that scope ends.
 * @param served the board, with the `close` that ends it
 */
const closedWhenDone = <T extends Closable>(served: T) => Object.assign(served, { [Symbol.asyncDispose]: () => served.close() });

test("a browser that has not paired gets the pairing page and no API, and a code from ticket:pair gets it a cookie that lasts a year", async () => {
  await using served = closedWhenDone(await ui([WORK], { uiBuilds: [builtUi().root] }));
  await assertPairingFlow(served);
});

async function assertPairingFlow(served: Served) {
  const queue = await fetch(`${served.base}/c/work/api/queue`);
  assert.equal(queue.status, 401);
  const unpaired = await fetch(`${served.base}/`);
  assert.equal(unpaired.status, 200);
  assert.match(await unpaired.text(), /<title>Pair this browser<\/title>/);
  const query = await fetch(`${served.base}/?token=${served.local.key}`, { redirect: "manual" });
  assert.equal(query.headers.get("set-cookie"), null, "the key in a URL pairs nothing");
  const minted = await fetch(`${served.base}/api/pair-code`, { method: "POST", headers: { "x-ticket-token": served.local.key } });
  const { code } = await minted.json() as PairCodeAnswer;
  const paired = await pairWith(served.base, code);
  assert.equal(paired.status, 200);
  const cookie = String(paired.headers.get("set-cookie"));
  assert.match(cookie, /^ticket_session=[0-9a-f]{48}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000$/);
  assert.equal(cookie.includes(served.local.key), false, "the browser gets a session of its own, not the key");
  const page = await fetch(`${served.base}/`, { headers: { cookie: cookie.split(";", 1)[0] } });
  assert.match(await page.text(), /<title>Next root<\/title>/, "a paired browser's / is the built UI");
  const reused = await pairWith(served.base, code);
  assert.equal(reused.status, 401, "a code pairs one browser");
}

test("a browser that is already paired and presses Pair again is answered as paired, with no new cookie, and spends no code", async () => {
  await using served = closedWhenDone(await ui([WORK], { uiBuilds: [builtUi().root] }));
  await assertAlreadyPairedAnswer(served);
});

async function assertAlreadyPairedAnswer(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const minted = await fetch(`${served.base}/api/pair-code`, { method: "POST", headers: { "x-ticket-token": served.local.key } });
  const { code } = await minted.json() as PairCodeAnswer;
  const again = await fetch(`${served.base}/pair`, { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ code: "WRONG-CODE" }) });
  assert.equal(again.status, 200, "not `no route POST /pair`");
  assert.deepEqual(await again.json(), { paired: true });
  assert.equal(again.headers.get("set-cookie"), null, "its own session stands");
  const spent = await pairWith(served.base, code);
  assert.equal(spent.status, 200, "the live code was not spent");
}

test("A11-202: the pairing page takes a paired browser back to the address it was asked for, with its query and anchor", async () => {
  await using served = closedWhenDone(await ui([WORK], { uiBuilds: [builtUi().root] }));
  await assertPairingPageReturnsToAddress(served);
});

async function assertPairingPageReturnsToAddress(served: Served) {
  const response = await fetch(`${served.base}/runs/A11-1?connection=work`);
  const page = await response.text();
  assert.match(page, /<title>Pair this browser<\/title>/);
  assert.ok(page.includes("location.replace(location.pathname + location.search + location.hash)"), "the page returns to its own address and not to /");
  assert.equal(page.includes('location.replace("/")'), false);
}

test("a wrong code, a pairing request that is too big or not an object, and a browser asking for a code are each refused", async () => {
  await using served = closedWhenDone(await ui([WORK]));
  await assertBadPairingRefused(served);
});

async function assertBadPairingRefused(served: Served) {
  const wrong = await pairWith(served.base, "ABCD-EFGH");
  assert.equal(wrong.status, 401);
  const wrongAnswer = await wrong.json() as ErrorAnswer;
  assert.match(wrongAnswer.error, /wrong, used or out of date\. Run atomaut ticket:pair/);
  const minted = await fetch(`${served.base}/api/pair-code`, { method: "POST", headers: { "x-ticket-token": served.local.key } });
  const { code } = await minted.json() as PairCodeAnswer;
  for (const body of ["null", "[]", "{", JSON.stringify({ code, pad: "x".repeat(2048) })]) {
    const refused = await fetch(`${served.base}/pair`, { method: "POST", body });
    assert.equal(refused.status, 400, body.slice(0, 20));
  }
  const paired = await pairWith(served.base, code);
  const cookie = String(paired.headers.get("set-cookie")).split(";", 1)[0];
  assert.notEqual(cookie, "null", "the bad requests left the code live");
  const browser = await fetch(`${served.base}/api/pair-code`, { method: "POST", headers: { cookie } });
  assert.equal(browser.status, 403);
  const browserAnswer = await browser.json() as ErrorAnswer;
  assert.match(browserAnswer.error, /made with the board key: run atomaut ticket:pair/);
}

test("a request is paired by the board key in its header, or by a session the service opened in its cookie, and never by the key as a cookie", () => {
  const KEY = "a".repeat(48);
  const sessions = { holds: (value: string) => value === "s".repeat(48) };
  assert.equal(pairedBy({ headers: { "x-ticket-token": KEY } }, KEY, sessions), "key");
  assert.equal(pairedBy({ headers: { cookie: `x=1; ticket_session=${"s".repeat(48)}` } }, KEY, sessions), "browser");
  assert.equal(pairedBy({ headers: { cookie: `ticket_session=${KEY}` } }, KEY, sessions), null, "the key never pairs a browser");
  assert.equal(pairedBy({ headers: { "x-ticket-token": "wrong", cookie: `ticket_session=${"s".repeat(48)}` } }, KEY, sessions), null, "a header, once sent, decides");
  assert.equal(pairedBy({ headers: {} }, KEY, sessions), null);
});
