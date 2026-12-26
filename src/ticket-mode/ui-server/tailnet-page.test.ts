// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the instance is a real `createBoard` on 127.0.0.1 with Linear and the pool injected; ssh is a fake runner
import { test } from "node:test";
import { request as httpRequest } from "node:http";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeExposure } from "../../plugins/fakes/exposure.ts";
import { boardKey, boardKeyPath } from "../remote-access/board-key.ts";
import { browserSessions, browserSessionsPath } from "../remote-access/browser-sessions.ts";
import { createConnections } from "../remote-access/connections.ts";
import { createUi } from "../ui-server.ts";
import { listen } from "./ui-server-fixture.ts";
import type { ConnectionsRead } from "../remote-access/connections.types.ts";
import type { CallCount, PairCode } from "./index.types.ts";
import type { MachineAddress, MachineNameRead, PageAnswer, SendAsRequest } from "./tailnet-page.types.ts";
import assert from "node:assert/strict";

type Paged = Awaited<ReturnType<typeof pageOver>>;

/** The page on the tailnet: its MagicDNS name is what `name` answers through the exposure, on the tailnet's port 9443, in front of no connections. */
async function tailnetPage(name: MachineNameRead) {
  const named = Object.assign(createFakeExposure({ name: "placeholder", ports: { ui: 9443, terminal: 9444 } }), { machineName: name, hosts: ({ name: machine, port }: MachineAddress) => [`${machine}:${port}`], origins: ({ name: machine, port }: MachineAddress) => [`https://${machine}:${port}`] });
  return pageOver(named);
}

/** The page in front of no connections, served by `exposure`. */
async function pageOver(exposure: ReturnType<typeof createFakeExposure>) {
  const stateDirectory = temporaryDirectory("ticket-ui-exposed-");
  const key = boardKey(boardKeyPath(stateDirectory));
  const sessions = browserSessions(browserSessionsPath(stateDirectory), () => 7);
  const read: ConnectionsRead = { connections: [], refusal: null, migrated: null };
  const connections = createConnections([], { local: { port: 4747, keyPath: boardKeyPath(stateDirectory) } });
  const served = await listen((port) => createUi({ port, key, sessions, read, connections, exposure }).handle);
  return { ...served, key, [Symbol.asyncDispose]: served.close };
}

test("with the page on the tailnet, the machine's name at the tailnet port is answered, and any other Host is refused", async () => {
  await using served = await tailnetPage(async () => "agents.tail1234.ts.net");
  await assertTailnetHostsAnswered(served);
});

async function assertTailnetHostsAnswered(served: Paged) {
  const pairing = await sendAs({ base: served.base, host: "agents.tail1234.ts.net:9443", path: "/" });
  assert.equal(pairing.status, 200, "the tailnet name at 9443 gets the pairing page");
  for (const host of ["agents.tail1234.ts.net:4748", "agents.tail1234.ts.net", "other.tail1234.ts.net:9443", "evil.example"]) await assertForeignHostRefused(served, host);
  const loopback = await sendAs({ base: served.base, host: `127.0.0.1:${served.port}`, path: "/" });
  assert.equal(loopback.status, 200, "the loopback Host still works");
}

async function assertForeignHostRefused(served: Paged, host: string) {
  const rejected = await sendAs({ base: served.base, host, path: "/" });
  assert.equal(rejected.status, 403, host);
  assert.match(rejected.body, /answers only to its own host/);
}

/**
 * A request to the page with `host` as its Host header: node:http, since fetch sets its own.
 *
 * @param request the request to the page, as the fields below describe it
 * @param request.base the page's base address
 * @param request.host the Host header the request is sent with, which may be a name the page does not answer to
 * @param request.path the path requested, as written
 * @param request.method the HTTP method, GET by default
 * @param request.headers extra headers, sent besides the Host header
 * @param request.body the request body, when there is one
 */
function sendAs({ base, host, path, method = "GET", headers = {}, body }: SendAsRequest) {
  return new Promise<PageAnswer>((resolve, reject) => {
    const request = httpRequest(`${base}${path}`, { method, headers: { host, ...headers } }, (response) => {
      let text = "";
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body: text, setCookie: String(response.headers["set-cookie"] ?? "") }));
    });
    request.on("error", reject);
    request.end(body);
  });
}

test("while the name cannot be read, a tailnet Host is refused, and the name is asked only for a Host that is not the page's own loopback", async () => {
  let asked = 0;
  await using served = await tailnetPage(async () => { asked++; return null; });
  await assertNameAskedOnlyOffLoopback(served, () => asked);
});

async function assertNameAskedOnlyOffLoopback(served: Paged, asked: CallCount) {
  await sendAs({ base: served.base, host: `127.0.0.1:${served.port}`, path: "/" });
  assert.equal(asked(), 0, "the loopback Host asks for no name");
  const foreign = await sendAs({ base: served.base, host: "agents.tail1234.ts.net:9443", path: "/" });
  assert.equal(foreign.status, 403);
  assert.equal(asked(), 1);
}

test("a write from the tailnet is allowed from its own origin, and refused from another", async () => {
  await using served = await tailnetPage(async () => "agents.tail1234.ts.net");
  await assertTailnetWriteOrigins(served);
});

async function assertTailnetWriteOrigins(served: Paged) {
  const own = await sendAs({ base: served.base, host: "agents.tail1234.ts.net:9443", path: "/pair", method: "POST", headers: { origin: "https://agents.tail1234.ts.net:9443", "content-type": "application/json" }, body: "{}" });
  assert.equal(own.status, 401, "the origin is its own, so only the pairing code refuses it");
  const cross = await sendAs({ base: served.base, host: "agents.tail1234.ts.net:9443", path: "/pair", method: "POST", headers: { origin: "https://evil.example" }, body: "{}" });
  assert.equal(cross.status, 403);
  assert.match(cross.body, /a write from another origin/);
}

test("a code from ticket:pair pairs a browser over the tailnet, and the paired browser reaches the page there", async () => {
  await using served = await tailnetPage(async () => "agents.tail1234.ts.net");
  await assertTailnetPairing(served);
});

async function assertTailnetPairing(served: Paged) {
  const host = "agents.tail1234.ts.net:9443";
  const minted = await sendAs({ base: served.base, host, path: "/api/pair-code", method: "POST", headers: { "x-ticket-token": served.key } });
  assert.equal(minted.status, 200);
  const { code } = JSON.parse(minted.body) as PairCode;
  const paired = await sendAs({ base: served.base, host, path: "/pair", method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  assert.equal(paired.status, 200);
  const cookie = paired.setCookie.split(";", 1)[0];
  assert.match(cookie, /^ticket_session=/);
  const connections = await sendAs({ base: served.base, host, path: "/api/connections", headers: { cookie } });
  assert.equal(connections.status, 200);
}

test("A11-162: a page whose exposure serves nothing (local) answers its loopback alone, and never asks the exposure for a name", async () => {
  const exposure = createFakeExposure();
  await using served = await pageOver(exposure);
  await assertLoopbackOnlyWithoutExposure(served, exposure);
});

async function assertLoopbackOnlyWithoutExposure(served: Paged, exposure: ReturnType<typeof createFakeExposure>) {
  const loopback = await sendAs({ base: served.base, host: `127.0.0.1:${served.port}`, path: "/" });
  assert.equal(loopback.status, 200);
  const foreign = await sendAs({ base: served.base, host: "agents.tail1234.ts.net:9443", path: "/" });
  assert.equal(foreign.status, 403, "a tailnet Host is not this page's");
  assert.deepEqual(exposure.calls, [], "and no name was asked of an exposure that serves nothing");
}
