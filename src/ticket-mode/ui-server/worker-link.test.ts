// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the instance is a real `createBoard` on 127.0.0.1 with Linear and the pool injected; ssh is a fake runner
import { test } from "node:test";
import assert from "node:assert/strict";
import { endedPage, isEnded, sameTerminal } from "../ui-server.ts";
import { pairedCookie, ui, WORK, type Served } from "./ui-server-fixture.ts";

const PLAIN = "http://127.0.0.1:7318/?ws=w1";

test("a paired browser that follows a worker link is redirected to the plain link with the worker's pairing code, and no store or referrer keeps it", async () => {
  const logged: string[] = [];
  const write = captureStderr(logged);
  const served = await ui([WORK], { mintTerminal: async () => ({ code: "654321" }) });
  try {
    await assertWorkerLinkRedirects(served, logged);
  } finally {
    process.stderr.write = write;
    await served.close();
  }
});

function captureStderr(logged: string[]) {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string) => { logged.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return write;
}

async function assertWorkerLinkRedirects(served: Served, logged: string[]) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const res = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent(PLAIN)}`, { headers: { cookie }, redirect: "manual" });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "http://127.0.0.1:7318/?ws=w1&pair=654321");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  assert.ok(!logged.join("").includes("654321"), "the code is not logged");
}

test("a worker link whose terminal cannot mint a code redirects to the plain link, unchanged", async () => {
  const served = await ui([WORK], { mintTerminal: async () => ({ code: null, note: "the worker terminal did not answer on 127.0.0.1:7318" }) });
  try {
    await assertPlainLinkUnchanged(served);
  } finally {
    await served.close();
  }
});

async function assertPlainLinkUnchanged(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const res = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent(PLAIN)}`, { headers: { cookie }, redirect: "manual" });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), PLAIN, "the link is sent as it was, and the browser pairs by hand");
}

/** The terminal template with the pane too, and the run whose terminal a link names: a finished new-ticket request on `w1:p1`. */
const TERMINAL_WITH_PANE = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";
const ENDED_QUEUE = { entries: [], max: 1, paused: true, writers: [{ id: "w1", request: "r", mode: "grill", form: {}, phase: "finished", queuedAt: 1, finishedAt: 5,
  failure: "its agent exited: its herdr workspace is gone", drafts: [], rejected: [], workspace: "w1", pane: "w1:p1" }] };

test("A11-129: a worker link whose run has ended answers a page that says so, with a link to the run and no code minted; a link to a live run still redirects with its code", async () => {
  let asked = 0;
  const served = await ui([WORK], { mintTerminal: async () => { asked += 1; return { code: "654321" }; }, queue: ENDED_QUEUE, terminal: TERMINAL_WITH_PANE });
  try {
    await assertEndedAndLiveLinks(served, () => asked);
  } finally {
    await served.close();
  }
});

async function assertEndedAndLiveLinks(served: Served, minted: () => number) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const ended = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent("http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal")}`, { headers: { cookie }, redirect: "manual" });
  assert.equal(ended.status, 200, "no redirect to a terminal that is gone");
  assert.equal(ended.headers.get("cache-control"), "no-store");
  const page = await ended.text();
  assert.match(page, /<h1>This run ended: failed<\/h1>/);
  assert.match(page, /its agent exited: its herdr workspace is gone/);
  assert.match(page, /href="\/tickets\?connection=work"/, "a writer run's request cards are on the Tickets page, which opens with the connection chosen");
  assert.equal(minted(), 0, "no code is minted for a run that is over");
  const live = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent("http://127.0.0.1:7318/?ws=w9&pane=w9%3Ap1&view=terminal")}`, { headers: { cookie }, redirect: "manual" });
  assert.equal(live.status, 302, "a link no run holds still redirects, as it always has");
  assert.equal(live.headers.get("location"), "http://127.0.0.1:7318/?ws=w9&pane=w9%3Ap1&view=terminal&pair=654321");
  assert.equal(minted(), 1);
}

test("A11-129: a worker link whose run lookup fails still redirects, as it did before the lookup existed", async () => {
  const served = await ui([WORK], { queue: ENDED_QUEUE, terminal: TERMINAL_WITH_PANE, lookupFails: true, mintTerminal: async () => ({ code: null, note: "the worker terminal did not answer" }) });
  try {
    await assertFailedLookupStillRedirects(served);
  } finally {
    await served.close();
  }
});

async function assertFailedLookupStillRedirects(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const link = "http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal";
  const res = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent(link)}`, { headers: { cookie }, redirect: "manual" });
  assert.equal(res.status, 302, "a failed lookup never blocks a good link");
  assert.equal(res.headers.get("location"), link, "the link goes out as it was, since no code could be minted either");
}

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
    await assertWorkerLinksRefused(served, () => asked);
  } finally {
    await served.close();
  }
});

async function assertWorkerLinksRefused(served: Served, minted: () => number) {
  const key = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent(PLAIN)}`, { headers: { "x-ticket-token": served.local.key }, redirect: "manual" });
  assert.equal(key.status, 403, "a script holding the key is not passed on");
  const cookie = await pairedCookie(served.base, served.local.key);
  for (const link of ["https://evil.example/?ws=w1", "http://127.0.0.1:9999/?ws=w1", "http://127.0.0.1:7318/?ws=w1&pane=w1", "http://127.0.0.1:7318/other?ws=w1", "javascript:alert(1)//?ws=w1", "http://127.0.0.1:7318/?ws="]) await assertRefusedLink(served, cookie, link);
  assert.equal((await fetch(`${served.base}/c/work/terminal`, { headers: { cookie }, redirect: "manual" })).status, 400, "a link is named");
  assert.equal((await fetch(`${served.base}/c/nobody/terminal?link=${encodeURIComponent(PLAIN)}`, { headers: { cookie }, redirect: "manual" })).status, 404);
  assert.equal(minted(), 0, "no code is asked for on a refused link");
}

async function assertRefusedLink(served: Served, cookie: string, link: string) {
  const res = await fetch(`${served.base}/c/work/terminal?link=${encodeURIComponent(link)}`, { headers: { cookie }, redirect: "manual" });
  assert.equal(res.status, 400, link);
  assert.equal(res.headers.get("location"), null, `${link}: no redirect`);
}

test("a paired browser cannot ask for a worker's code by calling the route itself: only a worker link gets one", async () => {
  const served = await ui([WORK], { mintTerminal: async () => ({ code: "654321" }) });
  try {
    await assertPairedCallRefused(served);
  } finally {
    await served.close();
  }
});

async function assertPairedCallRefused(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const direct = await fetch(`${served.base}/c/work/api/terminal-pair`, { method: "POST", headers: { cookie, origin: served.base } });
  assert.equal(direct.status, 403);
  assert.equal((await direct.text()).includes("654321"), false);
}

test("a worker link's address is taken only when it is the connection's own terminal, with the same names and literal values", () => {
  const template = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";
  assert.equal(sameTerminal("http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal", template), "http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal");
  assert.equal(sameTerminal("http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=other", template), null, "a literal value that differs");
  assert.equal(sameTerminal("http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal&pair=1", template), null, "a name the template lacks");
  assert.equal(sameTerminal("http://localhost:7318/?ws=w1&pane=p&view=terminal", template), null, "another origin");
  assert.equal(sameTerminal("https://127.0.0.1:7318/?ws=w1&pane=p&view=terminal", template), null, "another scheme");
});
