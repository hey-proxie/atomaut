// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the instance is a real `createBoard` on 127.0.0.1 with Linear and the pool injected; ssh is a fake runner
import { test } from "node:test";
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { readConnections } from "../remote-access/connections.ts";
import { LABELS, PERSONAL, pairedCookie, REMOTE_KEY, ui, WORK, type Served } from "./ui-server-fixture.ts";
import type { Connection } from "../remote-access/connections.types.ts";

test("a paired browser's call is passed on to this machine's instance with its key and its own Host, and never the browser's cookie", async () => {
  const served = await ui([WORK]);
  try {
    await assertCallPassedOn(served);
  } finally {
    await served.close();
  }
});

async function assertCallPassedOn(served: Served) {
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
}

test("an unpaired request and a script holding the key are passed on to no instance, and neither runs ssh", async () => {
  const served = await ui([WORK, PERSONAL]);
  try {
    await assertUnpairedPassedOnToNone(served);
  } finally {
    await served.close();
  }
});

async function assertUnpairedPassedOnToNone(served: Served) {
  for (const name of ["work", "personal"]) await assertScriptRefused(served, name);
  assert.equal(served.local.seen.length, 0, "this machine's instance was sent nothing");
  assert.equal(served.ssh.ran.length, 0, "no ssh for a request that is not passed on");
  const cookie = await pairedCookie(served.base, served.local.key);
  const unknown = await fetch(`${served.base}/c/gone/api/queue`, { headers: { cookie } });
  assert.equal(unknown.status, 404);
  assert.match((await unknown.json() as { error: string }).error, /no connection gone/);
}

async function assertScriptRefused(served: Served, name: string) {
  assert.equal((await fetch(`${served.base}/c/${name}/api/queue`)).status, 401, name);
  const script = await fetch(`${served.base}/c/${name}/api/queue`, { headers: { "x-ticket-token": served.local.key } });
  assert.equal(script.status, 403, name);
  assert.match((await script.json() as { error: string }).error, /only a paired browser is passed on to an instance/);
}

test("another host, a write from another origin, and an encoded path out of the allowlist are refused before any instance is called", async () => {
  const served = await ui([WORK]);
  try {
    await assertRefusedBeforeInstance(served);
  } finally {
    await served.close();
  }
});

async function assertRefusedBeforeInstance(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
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
}

test("a paired browser's call to an ssh connection carries that instance's key, which reaches no command line and no answer", async () => {
  const served = await ui([WORK, PERSONAL]);
  try {
    await assertSshKeyStaysRemote(served);
  } finally {
    await served.close();
  }
});

async function assertSshKeyStaysRemote(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const viewed = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
  assert.equal(viewed.status, 200);
  assert.equal((await viewed.text()).includes(REMOTE_KEY), false);
  assert.deepEqual(served.forwarded, [{ path: "/api/queue", key: REMOTE_KEY, host: "127.0.0.1:4747" }]);
  assert.equal(served.ssh.ran.flat().join(" ").includes(REMOTE_KEY), false, "the remote's key is on no command line");
}

test("A11-195: an SSH connection read once and then not reachable answers 502 with its sentence and the last read, and this machine's own failure carries none", async () => {
  const down = { value: false };
  const served = await ui([WORK, PERSONAL], { remembering: { stateDir: tmpDir("ticket-ui-last-known-"), down } });
  try {
    await assertLastKnownAnswers(served, down);
  } finally {
    await served.close();
  }
});

async function assertLastKnownAnswers(served: Served, down: { value: boolean }) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const live = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
  assert.equal(live.status, 200);
  Object.assign(down, { value: true });
  const gone = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
  assert.equal(gone.status, 502);
  const body = await gone.json() as { error: string; lastKnown: { value: unknown; readAt: string } };
  assert.equal(body.error, "cannot reach personal's instance over SSH: socket hang up. Is atomaut ticket:serve running there?");
  assert.deepEqual(body.lastKnown.value, { entries: [], max: 1, paused: false });
  assert.ok(Number.isFinite(Date.parse(body.lastKnown.readAt)));
  const unread = await fetch(`${served.base}/c/personal/api/tickets`, { headers: { cookie } });
  assert.equal(unread.status, 502);
  assert.equal("lastKnown" in await unread.json(), false, "a path nothing was read from has none");
}

test("a connection that cannot be reached answers its reason, and every other connection keeps answering", async () => {
  const served = await ui([WORK, PERSONAL], { sshFails: true });
  try {
    await assertUnreachableReason(served);
  } finally {
    await served.close();
  }
});

async function assertUnreachableReason(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const down = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
  assert.equal(down.status, 502);
  assert.deepEqual(await down.json(), { error: "cannot reach personal over SSH: agents: Permission denied (publickey)." });
  assert.equal((await fetch(`${served.base}/c/work/api/queue`, { headers: { cookie } })).status, 200);
}

test("the page is told each connection's name and how it is reached, never its target, address or key file, and why a file was refused", async () => {
  await assertNamedConnectionsListed();
  await assertLocalWithoutConnectionsFile();
});

async function assertNamedConnectionsListed() {
  const lab: Connection = { name: "lab", kind: "https", origin: "https://agents.example.ts.net", keyFile: "/keys/lab" };
  const served = await ui([WORK, PERSONAL, lab], { refusal: null });
  try {
    await assertConnectionsNamedOnly(served);
  } finally {
    await served.close();
  }
}

async function assertConnectionsNamedOnly(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const text = await (await fetch(`${served.base}/api/connections`, { headers: { cookie } })).text();
  assert.deepEqual(JSON.parse(text), { connections: [{ name: "work", kind: "local" }, { name: "personal", kind: "ssh" }, { name: "lab", kind: "https" }], refusal: null });
  for (const secret of ["agents", "example.ts.net", "/keys/lab"]) assert.equal(text.includes(secret), false, secret);
}

async function assertLocalWithoutConnectionsFile() {
  const empty = readConnections(tmpDir("ticket-ui-no-connections-"));
  const implicit = await ui(empty.connections, { refusal: "connections.json is refused, so only this machine's instance is shown: it is not valid JSON" });
  try {
    await assertLocalOnlyWhenFileRefused(implicit);
  } finally {
    await implicit.close();
  }
}

async function assertLocalOnlyWhenFileRefused(implicit: Served) {
  const cookie = await pairedCookie(implicit.base, implicit.local.key);
  assert.deepEqual(await (await fetch(`${implicit.base}/api/connections`, { headers: { cookie } })).json(),
    { connections: [{ name: "local", kind: "local" }], refusal: "connections.json is refused, so only this machine's instance is shown: it is not valid JSON" });
  assert.equal((await fetch(`${implicit.base}/c/local/api/queue`, { headers: { cookie } })).status, 200, "with no connections file the page shows this machine's instance");
}

test("a ticket's labels reach a paired browser through a connection, with nothing new passed on", async () => {
  const served = await ui([WORK]);
  try {
    await assertLabelsReachPage(served);
  } finally {
    await served.close();
  }
});

async function assertLabelsReachPage(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const tickets = await (await fetch(`${served.base}/c/work/api/tickets`, { headers: { cookie } })).json() as { labels?: unknown }[];
  assert.deepEqual(tickets[0].labels, LABELS, "the Pick route the page already reads carries them");
}
