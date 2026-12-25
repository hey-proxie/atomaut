// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the instance is a real `createBoard` on 127.0.0.1 with Linear and the pool injected; ssh is a fake runner
import { test } from "node:test";
import { request as httpRequest } from "node:http";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { readConnections } from "../remote-access/connections.ts";
import { LABELS, PERSONAL, pairedCookie, REMOTE_KEY, ui, WORK } from "./ui-server-fixture.ts";
import type { Served } from "./ui-server-fixture.ts";
import type { Connection } from "../remote-access/connections.types.ts";
import type { Closable, EntriesReply, TerminalReply, PausedReply, ErrorBody, RawReply, ValueReply, GoneBody, LabelsReply } from "./instance-calls.types.ts";
import assert from "node:assert/strict";

/**
 * A fixture that is closed when its scope ends: `await using` awaits its `close`.
 * @param served the fixture, which must have `close`
 */
const disposable = <T extends Closable>(served: T): T & AsyncDisposable => Object.assign(served, { [Symbol.asyncDispose]: () => served.close() });

test("a paired browser's call is passed on to this machine's instance with its key and its own Host, and never the browser's cookie", async () => {
  await using served = disposable(await ui([WORK]));
  await assertCallPassedOn(served);
});

async function assertCallPassedOn(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const queue = await fetch(`${served.base}/c/work/api/queue`, { headers: { cookie } });
  assert.equal(queue.status, 200);
  assert.deepEqual((await queue.json() as EntriesReply).entries, []);
  const fetchResult = await fetch(`${served.base}/c/work/api/config`, { headers: { cookie } });
  const config = await fetchResult.json() as TerminalReply;
  assert.equal(config.terminal, "http://127.0.0.1:7318/?ws={workspace}", "this machine's terminal is linked as it is");
  const posted = await fetch(`${served.base}/c/work/api/paused`, { method: "POST", headers: { cookie, "Content-Type": "application/json", origin: served.base }, body: JSON.stringify({ paused: false }) });
  assert.equal(posted.status, 200);
  assert.equal((await posted.json() as PausedReply).paused, false, "the instance took the write");
  const last = served.local.seen.at(-1)!;
  assert.equal(last.host, `127.0.0.1:${served.local.port}`, "the instance's DNS-rebinding guard sees its own host, not the page's");
  assert.equal(last["x-ticket-token"], served.local.key);
  assert.equal(last.cookie, undefined);
  assert.equal(last.origin, undefined);
}

test("an unpaired request and a script holding the key are passed on to no instance, and neither runs ssh", async () => {
  await using served = disposable(await ui([WORK, PERSONAL]));
  await assertUnpairedPassedOnToNone(served);
});

async function assertUnpairedPassedOnToNone(served: Served) {
  for (const name of ["work", "personal"]) await assertScriptRefused(served, name);
  assert.equal(served.local.seen.length, 0, "this machine's instance was sent nothing");
  assert.equal(served.ssh.ran.length, 0, "no ssh for a request that is not passed on");
  const cookie = await pairedCookie(served.base, served.local.key);
  const unknown = await fetch(`${served.base}/c/gone/api/queue`, { headers: { cookie } });
  assert.equal(unknown.status, 404);
  assert.match((await unknown.json() as ErrorBody).error, /no connection gone/);
}

async function assertScriptRefused(served: Served, name: string) {
  const fetchResult = await fetch(`${served.base}/c/${name}/api/queue`);
  assert.equal(fetchResult.status, 401, name);
  const script = await fetch(`${served.base}/c/${name}/api/queue`, { headers: { "x-ticket-token": served.local.key } });
  assert.equal(script.status, 403, name);
  assert.match((await script.json() as ErrorBody).error, /only a paired browser is passed on to an instance/);
}

test("another host, a write from another origin, and an encoded path out of the allowlist are refused before any instance is called", async () => {
  await using served = disposable(await ui([WORK]));
  await assertRefusedBeforeInstance(served);
});

async function assertRefusedBeforeInstance(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const rebound = await new Promise<RawReply>((done, fail) => {
    const request = httpRequest(`${served.base}/c/work/api/queue`, { headers: { cookie, host: "evil.example" } }, (response) => {
      let body = "";
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => done({ status: response.statusCode ?? 0, body }));
    });
    request.on("error", fail);
    request.end();
  });
  assert.equal(rebound.status, 403);
  assert.match(rebound.body, /answers only to its own host/);
  const crossSite = await fetch(`${served.base}/c/work/api/paused`, { method: "POST", headers: { cookie, origin: "https://evil.example" }, body: "{}" });
  assert.equal(crossSite.status, 403);
  assert.match((await crossSite.json() as ErrorBody).error, /a write from another origin/);
  const escaped = await fetch(`${served.base}/c/work/api/queue/NBF-1/%2e%2e/%2e%2e/pair-code`, { method: "POST", headers: { cookie }, body: "{}" });
  assert.equal(escaped.status, 403);
  assert.equal(served.local.seen.length, 0, "this machine's instance was sent nothing");
}

test("a paired browser's call to an ssh connection carries that instance's key, which reaches no command line and no answer", async () => {
  await using served = disposable(await ui([WORK, PERSONAL]));
  await assertSshKeyStaysRemote(served);
});

async function assertSshKeyStaysRemote(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const viewed = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
  assert.equal(viewed.status, 200);
  const awaitedValue = await viewed.text();
  assert.equal(awaitedValue.includes(REMOTE_KEY), false);
  assert.deepEqual(served.forwarded, [{ path: "/api/queue", key: REMOTE_KEY, host: "127.0.0.1:4747" }]);
  assert.equal(served.ssh.ran.flat().join(" ").includes(REMOTE_KEY), false, "the remote's key is on no command line");
}

test("A11-195: an SSH connection read once and then not reachable answers 502 with its sentence and the last read, and this machine's own failure carries none", async () => {
  const down = { value: false };
  await using served = disposable(await ui([WORK, PERSONAL], { remembering: { stateDir: temporaryDirectory("ticket-ui-last-known-"), down } }));
  await assertLastKnownAnswers(served, down);
});

async function assertLastKnownAnswers(served: Served, down: ValueReply) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const live = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
  assert.equal(live.status, 200);
  Object.assign(down, { value: true });
  const gone = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
  assert.equal(gone.status, 502);
  const body = await gone.json() as GoneBody;
  assert.equal(body.error, "cannot reach personal's instance over SSH: socket hang up. Is atomaut ticket:serve running there?");
  assert.deepEqual(body.lastKnown.value, { entries: [], max: 1, paused: false });
  assert.ok(Number.isFinite(Date.parse(body.lastKnown.readAt)));
  const unread = await fetch(`${served.base}/c/personal/api/tickets`, { headers: { cookie } });
  assert.equal(unread.status, 502);
  assert.equal("lastKnown" in await unread.json(), false, "a path nothing was read from has none");
}

test("a connection that cannot be reached answers its reason, and every other connection keeps answering", async () => {
  await using served = disposable(await ui([WORK, PERSONAL], { sshFails: true }));
  await assertUnreachableReason(served);
});

async function assertUnreachableReason(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const down = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
  assert.equal(down.status, 502);
  assert.deepEqual(await down.json(), { error: "cannot reach personal over SSH: agents: Permission denied (publickey)." });
  const fetchResult = await fetch(`${served.base}/c/work/api/queue`, { headers: { cookie } });
  assert.equal(fetchResult.status, 200);
}

test("the page is told each connection's name and how it is reached, never its target, address or key file, and why a file was refused", async () => {
  await assertNamedConnectionsListed();
  await assertLocalWithoutConnectionsFile();
});

async function assertNamedConnectionsListed() {
  const lab: Connection = { name: "lab", kind: "https", origin: "https://agents.example.ts.net", keyFile: "/keys/lab" };
  await using served = disposable(await ui([WORK, PERSONAL, lab], { refusal: null }));
  await assertConnectionsNamedOnly(served);
}

async function assertConnectionsNamedOnly(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const fetchResult = await fetch(`${served.base}/api/connections`, { headers: { cookie } });
  const text = await fetchResult.text();
  assert.deepEqual(JSON.parse(text), { connections: [{ name: "work", kind: "local" }, { name: "personal", kind: "ssh" }, { name: "lab", kind: "https" }], refusal: null });
  for (const secret of ["agents", "example.ts.net", "/keys/lab"]) assert.equal(text.includes(secret), false, secret);
}

async function assertLocalWithoutConnectionsFile() {
  const empty = readConnections(temporaryDirectory("ticket-ui-no-connections-"));
  await using implicit = disposable(await ui(empty.connections, { refusal: "connections.json is refused, so only this machine's instance is shown: it is not valid JSON" }));
  await assertLocalOnlyWhenFileRefused(implicit);
}

async function assertLocalOnlyWhenFileRefused(implicit: Served) {
  const cookie = await pairedCookie(implicit.base, implicit.local.key);
  const fetchResultNext = await fetch(`${implicit.base}/api/connections`, { headers: { cookie } });
  assert.deepEqual(await fetchResultNext.json(),
    { connections: [{ name: "local", kind: "local" }], refusal: "connections.json is refused, so only this machine's instance is shown: it is not valid JSON" });
  const fetchResultLater = await fetch(`${implicit.base}/c/local/api/queue`, { headers: { cookie } });
  assert.equal(fetchResultLater.status, 200, "with no connections file the page shows this machine's instance");
}

test("a ticket's labels reach a paired browser through a connection, with nothing new passed on", async () => {
  await using served = disposable(await ui([WORK]));
  await assertLabelsReachPage(served);
});

async function assertLabelsReachPage(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const fetchResult = await fetch(`${served.base}/c/work/api/tickets`, { headers: { cookie } });
  const tickets = await fetchResult.json() as LabelsReply[];
  assert.deepEqual(tickets[0].labels, LABELS, "the Pick route the page already reads carries them");
}
