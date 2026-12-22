// no-token: gh -- the instance is a real `createBoard` on 127.0.0.1 with Linear and the pool injected; ssh is a fake runner
import { test } from "node:test";
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { createFakeExposure } from "../plugins/fakes/exposure.ts";
import { readConnections, type Connection } from "./connections.ts";
import { endedPage, isEnded, pairedBy, sameTerminal } from "./ui-server.ts";
import {
  ENDED_QUEUE, LABELS, PERSONAL, PLAIN, REMOTE_KEY, TERMINAL_WITH_PANE, WORK, builtUi, pageOver,
  pairWith, pairedCookie, pairedOverBuild, rawRequest, sendAs, tailnetPage, typeAndCache, ui,
} from "./ui-server.test.support.ts";

test("a browser that has not paired gets the pairing page and no API, and a code from ticket:pair gets it a cookie that lasts a year", async () => {
  const served = await ui([WORK], { uiBuilds: [builtUi().root] });
  try {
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
    const page = await fetch(`${served.base}/`, { headers: { cookie: cookie.split(";")[0] } });
    assert.match(await page.text(), /<title>Next root<\/title>/, "a paired browser's / is the built UI");
    assert.equal((await pairWith(served.base, code)).status, 401, "a code pairs one browser");
  } finally {
    await served.close();
  }
});

test("a browser that is already paired and presses Pair again is answered as paired, with no new cookie, and spends no code", async () => {
  const served = await ui([WORK], { uiBuilds: [builtUi().root] });
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    const { code } = await (await fetch(`${served.base}/api/pair-code`, { method: "POST", headers: { "x-ticket-token": served.local.key } })).json() as { code: string };
    const again = await fetch(`${served.base}/pair`, { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ code: "WRONG-CODE" }) });
    assert.equal(again.status, 200, "not `no route POST /pair`");
    assert.deepEqual(await again.json(), { paired: true });
    assert.equal(again.headers.get("set-cookie"), null, "its own session stands");
    assert.equal((await pairWith(served.base, code)).status, 200, "the live code was not spent");
  } finally {
    await served.close();
  }
});

test("A11-202: the pairing page takes a paired browser back to the address it was asked for, with its query and anchor", async () => {
  const served = await ui([WORK], { uiBuilds: [builtUi().root] });
  try {
    const page = await (await fetch(`${served.base}/runs/A11-1?connection=work`)).text();
    assert.match(page, /<title>Pair this browser<\/title>/);
    assert.ok(page.includes("location.replace(location.pathname + location.search + location.hash)"), "the page returns to its own address and not to /");
    assert.equal(page.includes('location.replace("/")'), false);
  } finally {
    await served.close();
  }
});

test("a wrong code, a pairing request that is too big or not an object, and a browser asking for a code are each refused", async () => {
  const served = await ui([WORK]);
  try {
    const wrong = await pairWith(served.base, "ABCD-EFGH");
    assert.equal(wrong.status, 401);
    assert.match((await wrong.json() as { error: string }).error, /wrong, used or out of date\. Run atomaut ticket:pair/);
    const { code } = await (await fetch(`${served.base}/api/pair-code`, { method: "POST", headers: { "x-ticket-token": served.local.key } })).json() as { code: string };
    for (const body of ["null", "[]", "{", JSON.stringify({ code, pad: "x".repeat(2048) })]) assert.equal((await fetch(`${served.base}/pair`, { method: "POST", body })).status, 400, body.slice(0, 20));
    const cookie = String((await pairWith(served.base, code)).headers.get("set-cookie")).split(";")[0];
    assert.notEqual(cookie, "null", "the bad requests left the code live");
    const browser = await fetch(`${served.base}/api/pair-code`, { method: "POST", headers: { cookie } });
    assert.equal(browser.status, 403);
    assert.match((await browser.json() as { error: string }).error, /made with the board key: run atomaut ticket:pair/);
  } finally {
    await served.close();
  }
});

test("a paired browser's call is passed on to this machine's instance with its key and its own Host, and never the browser's cookie", async () => {
  const served = await ui([WORK]);
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    const queue = await fetch(`${served.base}/c/work/api/queue`, { headers: { cookie } });
    assert.equal(queue.status, 200);
    assert.deepEqual((await queue.json() as { entries: unknown[] }).entries, []);
    const config = await (await fetch(`${served.base}/c/work/api/config`, { headers: { cookie } })).json() as { terminal: string };
    assert.equal(config.terminal, "http://127.0.0.1:7318/?ws={workspace}", "this machine's terminal is linked as it is");
    const posted = await fetch(`${served.base}/c/work/api/paused`, { method: "POST", headers: { cookie, "Content-Type": "application/json", origin: served.base }, body: JSON.stringify({ paused: false }) });
    assert.equal(posted.status, 200);
    assert.equal((await posted.json() as { paused: boolean }).paused, false, "the instance took the write");
    const last = served.local.seen.at(-1)!;
    assert.equal(last.host, `127.0.0.1:${served.local.port}`, "the instance's DNS-rebinding guard sees its own host, not the page's");
    assert.equal(last["x-ticket-token"], served.local.key);
    assert.equal(last.cookie, undefined);
    assert.equal(last.origin, undefined);
  } finally {
    await served.close();
  }
});

test("an unpaired request and a script holding the key are passed on to no instance, and neither runs ssh", async () => {
  const served = await ui([WORK, PERSONAL]);
  try {
    for (const name of ["work", "personal"]) {
      assert.equal((await fetch(`${served.base}/c/${name}/api/queue`)).status, 401, name);
      const script = await fetch(`${served.base}/c/${name}/api/queue`, { headers: { "x-ticket-token": served.local.key } });
      assert.equal(script.status, 403, name);
      assert.match((await script.json() as { error: string }).error, /only a paired browser is passed on to an instance/);
    }
    assert.equal(served.local.seen.length, 0, "this machine's instance was sent nothing");
    assert.equal(served.ssh.ran.length, 0, "no ssh for a request that is not passed on");
    const cookie = await pairedCookie(served.base, served.local.key);
    const unknown = await fetch(`${served.base}/c/gone/api/queue`, { headers: { cookie } });
    assert.equal(unknown.status, 404);
    assert.match((await unknown.json() as { error: string }).error, /no connection gone/);
  } finally {
    await served.close();
  }
});

test("another host, a write from another origin, and an encoded path out of the allowlist are refused before any instance is called", async () => {
  const served = await ui([WORK]);
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    // fetch sets Host itself, so a DNS-rebound name is sent with node:http.
    const rebound = await new Promise<{ status: number; body: string }>((done, fail) => {
      const req = httpRequest(`${served.base}/c/work/api/queue`, { headers: { cookie, host: "evil.example" } }, (res) => {
        let body = "";
        res.on("data", (chunk) => { body += chunk; });
        res.on("end", () => done({ status: res.statusCode ?? 0, body }));
      });
      req.on("error", fail);
      req.end();
    });
    assert.equal(rebound.status, 403);
    assert.match(rebound.body, /answers only to its own host/);
    const crossSite = await fetch(`${served.base}/c/work/api/paused`, { method: "POST", headers: { cookie, origin: "https://evil.example" }, body: "{}" });
    assert.equal(crossSite.status, 403);
    assert.match((await crossSite.json() as { error: string }).error, /a write from another origin/);
    const escaped = await fetch(`${served.base}/c/work/api/queue/NBF-1/%2e%2e/%2e%2e/pair-code`, { method: "POST", headers: { cookie }, body: "{}" });
    assert.equal(escaped.status, 403);
    assert.equal(served.local.seen.length, 0, "this machine's instance was sent nothing");
  } finally {
    await served.close();
  }
});

test("a paired browser's call to an ssh connection carries that instance's key, which reaches no command line and no answer", async () => {
  const served = await ui([WORK, PERSONAL]);
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    const viewed = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
    assert.equal(viewed.status, 200);
    assert.equal((await viewed.text()).includes(REMOTE_KEY), false);
    assert.deepEqual(served.forwarded, [{ path: "/api/queue", key: REMOTE_KEY, host: "127.0.0.1:4747" }]);
    assert.equal(served.ssh.ran.flat().join(" ").includes(REMOTE_KEY), false, "the remote's key is on no command line");
  } finally {
    await served.close();
  }
});

test("A11-195: an SSH connection read once and then not reachable answers 502 with its sentence and the last read, and this machine's own failure carries none", async () => {
  const down = { value: false };
  const served = await ui([WORK, PERSONAL], { remembering: { stateDir: tmpDir("ticket-ui-last-known-"), down } });
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    const live = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
    assert.equal(live.status, 200);
    down.value = true;
    const gone = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
    assert.equal(gone.status, 502);
    const body = await gone.json() as { error: string; lastKnown: { value: unknown; readAt: string } };
    assert.equal(body.error, "cannot reach personal's instance over SSH: socket hang up. Is atomaut ticket:serve running there?");
    assert.deepEqual(body.lastKnown.value, { entries: [], max: 1, paused: false });
    assert.ok(Number.isFinite(Date.parse(body.lastKnown.readAt)));
    const unread = await fetch(`${served.base}/c/personal/api/tickets`, { headers: { cookie } });
    assert.equal(unread.status, 502);
    assert.equal("lastKnown" in await unread.json(), false, "a path nothing was read from has none");
  } finally {
    await served.close();
  }
});

test("a connection that cannot be reached answers its reason, and every other connection keeps answering", async () => {
  const served = await ui([WORK, PERSONAL], { sshFails: true });
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    const down = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
    assert.equal(down.status, 502);
    assert.deepEqual(await down.json(), { error: "cannot reach personal over SSH: agents: Permission denied (publickey)." });
    assert.equal((await fetch(`${served.base}/c/work/api/queue`, { headers: { cookie } })).status, 200);
  } finally {
    await served.close();
  }
});

test("the page is told each connection's name and how it is reached, never its target, address or key file, and why a file was refused", async () => {
  const lab: Connection = { name: "lab", kind: "https", origin: "https://agents.example.ts.net", keyFile: "/keys/lab" };
  const served = await ui([WORK, PERSONAL, lab], { refusal: null });
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    const text = await (await fetch(`${served.base}/api/connections`, { headers: { cookie } })).text();
    assert.deepEqual(JSON.parse(text), { connections: [{ name: "work", kind: "local" }, { name: "personal", kind: "ssh" }, { name: "lab", kind: "https" }], refusal: null });
    for (const secret of ["agents", "example.ts.net", "/keys/lab"]) assert.equal(text.includes(secret), false, secret);
  } finally {
    await served.close();
  }
  const empty = readConnections(tmpDir("ticket-ui-no-connections-"));
  const implicit = await ui(empty.connections, { refusal: "connections.json is refused, so only this machine's instance is shown: it is not valid JSON" });
  try {
    const cookie = await pairedCookie(implicit.base, implicit.local.key);
    assert.deepEqual(await (await fetch(`${implicit.base}/api/connections`, { headers: { cookie } })).json(),
      { connections: [{ name: "local", kind: "local" }], refusal: "connections.json is refused, so only this machine's instance is shown: it is not valid JSON" });
    assert.equal((await fetch(`${implicit.base}/c/local/api/queue`, { headers: { cookie } })).status, 200, "with no connections file the page shows this machine's instance");
  } finally {
    await implicit.close();
  }
});

test("a request is paired by the board key in its header, or by a session the service opened in its cookie, and never by the key as a cookie", () => {
  const KEY = "a".repeat(48);
  const sessions = { holds: (value: string) => value === "s".repeat(48) };
  assert.equal(pairedBy({ headers: { "x-ticket-token": KEY } }, KEY, sessions), "key");
  assert.equal(pairedBy({ headers: { cookie: `x=1; ticket_session=${"s".repeat(48)}` } }, KEY, sessions), "browser");
  assert.equal(pairedBy({ headers: { cookie: `ticket_session=${KEY}` } }, KEY, sessions), null, "the key never pairs a browser");
  assert.equal(pairedBy({ headers: { "x-ticket-token": "wrong", cookie: `ticket_session=${"s".repeat(48)}` } }, KEY, sessions), null, "a header, once sent, decides");
  assert.equal(pairedBy({ headers: {} }, KEY, sessions), null);
});

test("a ticket's labels reach a paired browser through a connection, with nothing new passed on", async () => {
  const served = await ui([WORK]);
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    const tickets = await (await fetch(`${served.base}/c/work/api/tickets`, { headers: { cookie } })).json() as { labels?: unknown }[];
    assert.deepEqual(tickets[0].labels, LABELS, "the Pick route the page already reads carries them");
  } finally {
    await served.close();
  }
});

test("with the page on the tailnet, the machine's name at the tailnet port is answered, and any other Host is refused", async () => {
  const served = await tailnetPage(async () => "agents.tail1234.ts.net");
  try {
    assert.equal((await sendAs(served.base, "agents.tail1234.ts.net:9443", "/")).status, 200, "the tailnet name at 9443 gets the pairing page");
    for (const host of ["agents.tail1234.ts.net:4748", "agents.tail1234.ts.net", "other.tail1234.ts.net:9443", "evil.example"]) {
      const rejected = await sendAs(served.base, host, "/");
      assert.equal(rejected.status, 403, host);
      assert.match(rejected.body, /answers only to its own host/);
    }
    assert.equal((await sendAs(served.base, `127.0.0.1:${served.port}`, "/")).status, 200, "the loopback Host still works");
  } finally {
    await served.close();
  }
});

test("while the name cannot be read, a tailnet Host is refused, and the name is asked only for a Host that is not the page's own loopback", async () => {
  let asked = 0;
  const served = await tailnetPage(async () => { asked++; return null; });
  try {
    await sendAs(served.base, `127.0.0.1:${served.port}`, "/");
    assert.equal(asked, 0, "the loopback Host asks for no name");
    assert.equal((await sendAs(served.base, "agents.tail1234.ts.net:9443", "/")).status, 403);
    assert.equal(asked, 1);
  } finally {
    await served.close();
  }
});

test("a write from the tailnet is allowed from its own origin, and refused from another", async () => {
  const served = await tailnetPage(async () => "agents.tail1234.ts.net");
  try {
    const own = await sendAs(served.base, "agents.tail1234.ts.net:9443", "/pair", { method: "POST", headers: { origin: "https://agents.tail1234.ts.net:9443", "content-type": "application/json" }, body: "{}" });
    assert.equal(own.status, 401, "the origin is its own, so only the pairing code refuses it");
    const cross = await sendAs(served.base, "agents.tail1234.ts.net:9443", "/pair", { method: "POST", headers: { origin: "https://evil.example" }, body: "{}" });
    assert.equal(cross.status, 403);
    assert.match(cross.body, /a write from another origin/);
  } finally {
    await served.close();
  }
});

test("a code from ticket:pair pairs a browser over the tailnet, and the paired browser reaches the page there", async () => {
  const served = await tailnetPage(async () => "agents.tail1234.ts.net");
  try {
    const host = "agents.tail1234.ts.net:9443";
    const minted = await sendAs(served.base, host, "/api/pair-code", { method: "POST", headers: { "x-ticket-token": served.key } });
    assert.equal(minted.status, 200);
    const { code } = JSON.parse(minted.body) as { code: string };
    const paired = await sendAs(served.base, host, "/pair", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
    assert.equal(paired.status, 200);
    const cookie = paired.setCookie.split(";")[0];
    assert.match(cookie, /^ticket_session=/);
    assert.equal((await sendAs(served.base, host, "/api/connections", { headers: { cookie } })).status, 200);
  } finally {
    await served.close();
  }
});

test("a paired browser that follows a worker link is redirected to the plain link with the worker's pairing code, and no store or referrer keeps it", async () => {
  const logged: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string) => { logged.push(String(chunk)); return true; }) as typeof process.stderr.write;
  const served = await ui([WORK], { mintTerminal: async () => ({ code: "654321" }) });
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    const res = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent(PLAIN)}`, { headers: { cookie }, redirect: "manual" });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "http://127.0.0.1:7318/?ws=w1&pair=654321");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.ok(!logged.join("").includes("654321"), "the code is not logged");
  } finally {
    process.stderr.write = write;
    await served.close();
  }
});

test("a worker link whose terminal cannot mint a code redirects to the plain link, unchanged", async () => {
  const served = await ui([WORK], { mintTerminal: async () => ({ code: null, note: "the worker terminal did not answer on 127.0.0.1:7318" }) });
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    const res = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent(PLAIN)}`, { headers: { cookie }, redirect: "manual" });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), PLAIN, "the link is sent as it was, and the browser pairs by hand");
  } finally {
    await served.close();
  }
});

test("A11-129: a worker link whose run has ended answers a page that says so, with a link to the run and no code minted; a link to a live run still redirects with its code", async () => {
  let asked = 0;
  const served = await ui([WORK], { mintTerminal: async () => { asked += 1; return { code: "654321" }; }, queue: ENDED_QUEUE, terminal: TERMINAL_WITH_PANE });
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    const ended = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent("http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal")}`, { headers: { cookie }, redirect: "manual" });
    assert.equal(ended.status, 200, "no redirect to a terminal that is gone");
    assert.equal(ended.headers.get("cache-control"), "no-store");
    const page = await ended.text();
    assert.match(page, /<h1>This run ended: failed<\/h1>/);
    assert.match(page, /its agent exited: its herdr workspace is gone/);
    assert.match(page, /href="\/tickets\?connection=work"/, "a writer run's request cards are on the Tickets page, which opens with the connection chosen");
    assert.equal(asked, 0, "no code is minted for a run that is over");
    const live = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent("http://127.0.0.1:7318/?ws=w9&pane=w9%3Ap1&view=terminal")}`, { headers: { cookie }, redirect: "manual" });
    assert.equal(live.status, 302, "a link no run holds still redirects, as it always has");
    assert.equal(live.headers.get("location"), "http://127.0.0.1:7318/?ws=w9&pane=w9%3Ap1&view=terminal&pair=654321");
    assert.equal(asked, 1);
  } finally {
    await served.close();
  }
});

test("A11-129: a worker link whose run lookup fails still redirects, as it did before the lookup existed", async () => {
  const served = await ui([WORK], { queue: ENDED_QUEUE, terminal: TERMINAL_WITH_PANE, lookupFails: true, mintTerminal: async () => ({ code: null, note: "the worker terminal did not answer" }) });
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    const link = "http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal";
    const res = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent(link)}`, { headers: { cookie }, redirect: "manual" });
    assert.equal(res.status, 302, "a failed lookup never blocks a good link");
    assert.equal(res.headers.get("location"), link, "the link goes out as it was, since no code could be minted either");
  } finally {
    await served.close();
  }
});

test("A11-129: only an answer naming an ended run ends a worker link, and the ended page shows each value as text, never as markup", () => {
  assert.equal(isEnded({ state: "live" }), false);
  assert.equal(isEnded({ state: "unknown" }), false);
  assert.equal(isEnded({ state: "ended", outcome: "weird", run: "w1" }), false, "an outcome the page does not name is not an ended run");
  assert.equal(isEnded(null), false);
  assert.equal(isEnded({ state: "ended", outcome: "finished", run: "NBF-1", kind: "ticket" }), true);
  const page = endedPage("a<b", { state: "ended", outcome: "finished", run: "NBF-1", kind: "ticket", reason: "<script>alert(1)</script>" });
  assert.match(page, /<h1>This run ended: finished<\/h1>/);
  assert.doesNotMatch(page, /<script>/, "the reason is text");
  assert.match(page, /&#60;script&#62;/);
  assert.match(page, /href="\/runs\/NBF-1\?connection=a%3Cb"/, "a ticket run links to its own page, with its connection chosen");
  assert.match(endedPage("work", { state: "ended", outcome: "failed", run: "p1", kind: "publish" }), /href="\/\?connection=work"/, "a publish run has no page of its own, so the board opens at its front page");
});

test("a worker link is followed only for a paired browser, and a link that is not this connection's worker terminal is refused before any code is asked for", async () => {
  let asked = 0;
  const served = await ui([WORK], { mintTerminal: async () => { asked += 1; return { code: "654321" }; } });
  try {
    const key = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent(PLAIN)}`, { headers: { "x-ticket-token": served.local.key }, redirect: "manual" });
    assert.equal(key.status, 403, "a script holding the key is not passed on");
    const cookie = await pairedCookie(served.base, served.local.key);
    for (const link of ["https://evil.example/?ws=w1", "http://127.0.0.1:9999/?ws=w1", "http://127.0.0.1:7318/?ws=w1&pane=w1", "http://127.0.0.1:7318/other?ws=w1", "javascript:alert(1)//?ws=w1", "http://127.0.0.1:7318/?ws="]) {
      const res = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent(link)}`, { headers: { cookie }, redirect: "manual" });
      assert.equal(res.status, 400, link);
      assert.equal(res.headers.get("location"), null, `${link}: no redirect`);
    }
    assert.equal((await fetch(`${served.base}/c/work/terminal`, { headers: { cookie }, redirect: "manual" })).status, 400, "a link is named");
    assert.equal((await fetch(`${served.base}/c/nobody/terminal?link=${encodeURIComponent(PLAIN)}`, { headers: { cookie }, redirect: "manual" })).status, 404);
    assert.equal(asked, 0, "no code is asked for on a refused link");
  } finally {
    await served.close();
  }
});

test("a paired browser cannot ask for a worker's code by calling the route itself: only a worker link gets one", async () => {
  const served = await ui([WORK], { mintTerminal: async () => ({ code: "654321" }) });
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    const direct = await fetch(`${served.base}/c/work/api/terminal-pair`, { method: "POST", headers: { cookie, origin: served.base } });
    assert.equal(direct.status, 403);
    assert.equal((await direct.text()).includes("654321"), false);
  } finally {
    await served.close();
  }
});

test("a worker link's address is taken only when it is the connection's own terminal, with the same names and literal values", () => {
  const template = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";
  assert.equal(sameTerminal("http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal", template), "http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal");
  assert.equal(sameTerminal("http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=other", template), null, "a literal value that differs");
  assert.equal(sameTerminal("http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal&pair=1", template), null, "a name the template lacks");
  assert.equal(sameTerminal("http://localhost:7318/?ws=w1&pane=p&view=terminal", template), null, "another origin");
  assert.equal(sameTerminal("https://127.0.0.1:7318/?ws=w1&pane=p&view=terminal", template), null, "another scheme");
});

test("A11-162: a page whose exposure serves nothing (local) answers its loopback alone, and never asks the exposure for a name", async () => {
  const exposure = createFakeExposure();
  const served = await pageOver(exposure);
  try {
    assert.equal((await sendAs(served.base, `127.0.0.1:${served.port}`, "/")).status, 200);
    assert.equal((await sendAs(served.base, "agents.tail1234.ts.net:9443", "/")).status, 403, "a tailnet Host is not this page's");
    assert.deepEqual(exposure.calls, [], "and no name was asked of an exposure that serves nothing");
  } finally {
    await served.close();
  }
});

test("A11-202: a paired browser is served the built page at / with no-cache and the page policy, and a route falls back to the page above it", async () => {
  const { served, cookie } = await pairedOverBuild();
  try {
    const page = await fetch(`${served.base}/`, { headers: { cookie } });
    assert.equal(page.status, 200);
    assert.equal(await page.text(), "<!doctype html><title>Next root</title>");
    assert.deepEqual(typeAndCache(page), { type: "text/html; charset=utf-8", cache: "no-cache", sniff: "nosniff" });
    assert.match(String(page.headers.get("content-security-policy")), /script-src 'self' 'unsafe-inline'/);
    for (const [path, title] of [["/settings/", "Next settings"], ["/settings", "Next settings"], ["/settings/deep/route", "Next settings"], ["/runs/A11-1", "Next runs"], ["/boards/12", "Next root"]]) {
      assert.match(await (await fetch(`${served.base}${path}`, { headers: { cookie } })).text(), new RegExp(`<title>${title}</title>`), path);
    }
    const head = await rawRequest(served.base, "/", { method: "HEAD", headers: { cookie } });
    assert.equal(head.status, 200);
    assert.equal(head.headers["cache-control"], "no-cache");
    assert.equal(head.body, "");
  } finally {
    await served.close();
  }
});

