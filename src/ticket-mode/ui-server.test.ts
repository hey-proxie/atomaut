// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the instance is a real `createBoard` on 127.0.0.1 with Linear and the pool injected; ssh is a fake runner
import { test } from "node:test";
import assert from "node:assert/strict";
import { pairedBy } from "./ui-server.ts";
import { builtUi, pairedCookie, pairWith, ui, WORK, type Served } from "./ui-server/ui-server-fixture.ts";

test("a browser that has not paired gets the pairing page and no API, and a code from ticket:pair gets it a cookie that lasts a year", async () => {
  const served = await ui([WORK], { uiBuilds: [builtUi().root] });
  try {
    await assertPairingFlow(served);
  } finally {
    await served.close();
  }
});

async function assertPairingFlow(served: Served) {
  assert.equal((await fetch(`${served.base}/c/work/api/queue`)).status, 401);
  const unpaired = await fetch(`${served.base}/`);
  assert.equal(unpaired.status, 200);
  assert.match(await unpaired.text(), /<title>Pair this browser<\/title>/);
  assert.equal((await fetch(`${served.base}/?token=${served.local.key}`, { redirect: "manual" })).headers.get("set-cookie"), null, "the key in a URL pairs nothing");
  const { code } = await (await fetch(`${served.base}/api/pair-code`, { method: "POST", headers: { "x-ticket-token": served.local.key } })).json() as { code: string };
  const paired = await pairWith(served.base, code);
  assert.equal(paired.status, 200);
  const cookie = String(paired.headers.get("set-cookie"));
  assert.match(cookie, /^ticket_session=[0-9a-f]{48}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=31536000$/);
  assert.equal(cookie.includes(served.local.key), false, "the browser gets a session of its own, not the key");
  const page = await fetch(`${served.base}/`, { headers: { cookie: cookie.split(";", 1)[0] } });
  assert.match(await page.text(), /<title>Next root<\/title>/, "a paired browser's / is the built UI");
  assert.equal((await pairWith(served.base, code)).status, 401, "a code pairs one browser");
}

test("a browser that is already paired and presses Pair again is answered as paired, with no new cookie, and spends no code", async () => {
  const served = await ui([WORK], { uiBuilds: [builtUi().root] });
  try {
    await assertAlreadyPairedAnswer(served);
  } finally {
    await served.close();
  }
});

async function assertAlreadyPairedAnswer(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const { code } = await (await fetch(`${served.base}/api/pair-code`, { method: "POST", headers: { "x-ticket-token": served.local.key } })).json() as { code: string };
  const again = await fetch(`${served.base}/pair`, { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ code: "WRONG-CODE" }) });
  assert.equal(again.status, 200, "not `no route POST /pair`");
  assert.deepEqual(await again.json(), { paired: true });
  assert.equal(again.headers.get("set-cookie"), null, "its own session stands");
  assert.equal((await pairWith(served.base, code)).status, 200, "the live code was not spent");
}

test("A11-202: the pairing page takes a paired browser back to the address it was asked for, with its query and anchor", async () => {
  const served = await ui([WORK], { uiBuilds: [builtUi().root] });
  try {
    await assertPairingPageReturnsToAddress(served);
  } finally {
    await served.close();
  }
});

async function assertPairingPageReturnsToAddress(served: Served) {
  const page = await (await fetch(`${served.base}/runs/A11-1?connection=work`)).text();
  assert.match(page, /<title>Pair this browser<\/title>/);
  assert.ok(page.includes("location.replace(location.pathname + location.search + location.hash)"), "the page returns to its own address and not to /");
  assert.equal(page.includes('location.replace("/")'), false);
}

test("a wrong code, a pairing request that is too big or not an object, and a browser asking for a code are each refused", async () => {
  const served = await ui([WORK]);
  try {
    await assertBadPairingRefused(served);
  } finally {
    await served.close();
  }
});

async function assertBadPairingRefused(served: Served) {
  const wrong = await pairWith(served.base, "ABCD-EFGH");
  assert.equal(wrong.status, 401);
  assert.match((await wrong.json() as { error: string }).error, /wrong, used or out of date\. Run atomaut ticket:pair/);
  const { code } = await (await fetch(`${served.base}/api/pair-code`, { method: "POST", headers: { "x-ticket-token": served.local.key } })).json() as { code: string };
  for (const body of ["null", "[]", "{", JSON.stringify({ code, pad: "x".repeat(2048) })]) assert.equal((await fetch(`${served.base}/pair`, { method: "POST", body })).status, 400, body.slice(0, 20));
  const cookie = String((await pairWith(served.base, code)).headers.get("set-cookie")).split(";", 1)[0];
  assert.notEqual(cookie, "null", "the bad requests left the code live");
  const browser = await fetch(`${served.base}/api/pair-code`, { method: "POST", headers: { cookie } });
  assert.equal(browser.status, 403);
  assert.match((await browser.json() as { error: string }).error, /made with the board key: run atomaut ticket:pair/);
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
