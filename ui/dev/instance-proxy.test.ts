import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { instanceProxy, parseRemoteInfo, runRemoteInfo } from "./instance-proxy.ts";
import type { CallAnswer, CallRequest, DevelopmentServer, FakeInstance, ReadRemoteInfo, TrackedServer } from "./instance-proxy.types.ts";

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef";

/**
 * A fake instance on a free port: it records what it was sent and answers `status` with `answer` as JSON.
 * @param status the HTTP status it answers with
 * @param answer the value it answers with, sent as JSON
 */
async function fakeInstance(status: number, answer: unknown): Promise<FakeInstance> {
  const seen: FakeInstance["seen"] = [];
  const server = createServer((incoming, response) => {
    let body = "";
    incoming.on("data", (chunk: Buffer) => { body += chunk.toString("utf8"); });
    incoming.on("end", () => {
      seen.push({ method: incoming.method, url: incoming.url, headers: incoming.headers, body });
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { server, port: (server.address() as AddressInfo).port, seen };
}

/**
 * The dev server's middleware on a free port, as Vite mounts it: `/api/*` is passed on, anything else reaches `next`.
 * @param readRemoteInfo the reader the proxy takes the instance's port and key from
 */
async function developmentServer(readRemoteInfo: ReadRemoteInfo): Promise<DevelopmentServer> {
  const proxy = instanceProxy(readRemoteInfo);
  const server = createServer((incoming, response) => proxy.handle(incoming, response, () => { response.writeHead(200).end("next"); }));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { server, port: (server.address() as AddressInfo).port, proxy };
}

function call(port: number, { method, path, headers = {}, body }: CallRequest): Promise<CallAnswer> {
  return new Promise((done, fail) => {
    const outgoing = request({ host: "127.0.0.1", port, method, path, headers }, (response) => {
      let text = "";
      response.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
      response.on("end", () => done({ status: response.statusCode ?? 0, text }));
    });
    outgoing.on("error", fail);
    outgoing.end(body);
  });
}

const open: Server[] = [];
const track = <T extends TrackedServer>(started: T): T => { open.push(started.server); return started; };
afterEach(async () => {
  await Promise.all(open.splice(0).map((server) => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); })));
});

const remoteInfoFor = (port: number): ReadRemoteInfo => async () => JSON.stringify({ port, key: KEY, terminal: "t" });

describe("the dev proxy's call to the instance", () => {
  it("sends the key and the instance's own host, and nothing of the browser's", async () => {
    const instance = track(await fakeInstance(200, { ok: true }));
    const development = track(await developmentServer(remoteInfoFor(instance.port)));
    const answer = await call(development.port, { method: "GET", path: "/api/config?x=1", headers: { cookie: "session=secret", authorization: "Bearer browser" } });
    expect(answer).toEqual({ status: 200, text: JSON.stringify({ ok: true }) });
    expect(instance.seen).toHaveLength(1);
    expect(instance.seen[0].url).toBe("/api/config?x=1");
    expect(instance.seen[0].headers["x-ticket-token"]).toBe(KEY);
    expect(instance.seen[0].headers.host).toBe(`127.0.0.1:${instance.port}`);
    expect(instance.seen[0].headers.cookie).toBeUndefined();
    expect(instance.seen[0].headers.authorization).toBeUndefined();
  });

  it("passes a POST body on with its type, and the instance's status back", async () => {
    const instance = track(await fakeInstance(409, { error: "no" }));
    const development = track(await developmentServer(remoteInfoFor(instance.port)));
    const answer = await call(development.port, { method: "POST", path: "/api/queue", headers: { "content-type": "application/json" }, body: '{"a":1}' });
    expect(answer).toEqual({ status: 409, text: JSON.stringify({ error: "no" }) });
    expect(instance.seen[0].method).toBe("POST");
    expect(instance.seen[0].body).toBe('{"a":1}');
    expect(instance.seen[0].headers["content-type"]).toBe("application/json");
  });

  it("leaves a path outside /api to the dev server", async () => {
    const development = track(await developmentServer(async () => { throw new Error("must not be read"); }));
    expect(await call(development.port, { method: "GET", path: "/" })).toEqual({ status: 200, text: "next" });
    expect(await call(development.port, { method: "GET", path: "/apiary" })).toEqual({ status: 200, text: "next" });
  });
});

describe("the dev proxy with no instance", () => {
  it("answers 502 with remote-info's own error, and reads again on the next call", async () => {
    const instance = track(await fakeInstance(200, { ok: true }));
    let reads = 0;
    const development = track(await developmentServer(async () => {
      reads += 1;
      if (reads === 1) throw new Error("ticket:remote-info: /state/tickets/board.key does not exist: start the instance once with atomaut ticket:serve, which makes it");
      return JSON.stringify({ port: instance.port, key: KEY });
    }));
    const refused = await call(development.port, { method: "GET", path: "/api/config" });
    expect(refused.status).toBe(502);
    expect(JSON.parse(refused.text).error).toBe("cannot reach the instance: ticket:remote-info: /state/tickets/board.key does not exist: start the instance once with atomaut ticket:serve, which makes it");
    const retried = await call(development.port, { method: "GET", path: "/api/config" });
    expect(retried.status).toBe(200);
    expect(reads).toBe(2);
  });

  it("starts without an instance: warming a failing read throws nothing", async () => {
    const proxy = instanceProxy(async () => { throw new Error("no host file"); });
    expect(() => proxy.warm()).not.toThrow();
    await new Promise((done) => setTimeout(done, 10));
  });

  it("answers 502, naming the port, when the instance does not answer", async () => {
    const gone = await fakeInstance(200, {});
    const { port } = gone;
    gone.server.close();
    const development = track(await developmentServer(remoteInfoFor(port)));
    const answer = await call(development.port, { method: "GET", path: "/api/config" });
    expect(answer.status).toBe(502);
    expect(JSON.parse(answer.text).error).toContain(`cannot reach the instance at 127.0.0.1:${port}`);
    expect(answer.text).not.toContain(KEY);
  });

  it("reads the instance again on the call after one that could not reach it, so a restart on another port is followed", async () => {
    const gone = await fakeInstance(200, {});
    const deadPort = gone.port;
    gone.server.close();
    const restarted = track(await fakeInstance(200, { ok: true }));
    const ports = [deadPort, restarted.port];
    let reads = 0;
    const development = track(await developmentServer(async () => JSON.stringify({ port: ports[reads++], key: KEY })));
    const first = await call(development.port, { method: "GET", path: "/api/config" });
    expect(first.status).toBe(502);
    expect(await call(development.port, { method: "GET", path: "/api/config" })).toEqual({ status: 200, text: JSON.stringify({ ok: true }) });
    expect(reads).toBe(2);
    expect(restarted.seen).toHaveLength(1);
  });

  it("answers 502 when the instance refuses the key, and reads the key again next time", async () => {
    const refusing = track(await fakeInstance(401, { error: "unauthorized" }));
    let reads = 0;
    const development = track(await developmentServer(async () => { reads += 1; return JSON.stringify({ port: refusing.port, key: KEY }); }));
    const answer = await call(development.port, { method: "GET", path: "/api/config" });
    expect(answer.status).toBe(502);
    expect(answer.text).not.toContain(KEY);
    await call(development.port, { method: "GET", path: "/api/config" });
    expect(reads).toBe(2);
  });
});

describe("the instance read from remote-info", () => {
  it("is the port and the key", () => {
    expect(parseRemoteInfo(JSON.stringify({ port: 8123, key: KEY, terminal: "t" }))).toEqual({ port: 8123, key: KEY });
  });

  it.each([
    ["not JSON", `nope ${KEY}`],
    ["no port", JSON.stringify({ key: KEY })],
    ["a port that is not a number", JSON.stringify({ port: "8123", key: KEY })],
    ["no key", JSON.stringify({ port: 8123 })],
    ["an empty key", JSON.stringify({ port: 8123, key: "" })],
    ["null", "null"],
  ])("refuses %s without printing the text, which holds the key", (_name, stdout) => {
    const message = refusalOf(stdout);
    expect(message).toMatch(/^ticket:remote-info /);
    expect(message).not.toContain(KEY);
  });
});

/**
 * What `parseRemoteInfo` threw for `stdout`, or "" when it threw nothing.
 * @param stdout the text it is given
 */
function refusalOf(stdout: string): string {
  try {
    parseRemoteInfo(stdout);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

describe("running the checkout's ticket:remote-info", () => {
  let checkout = "";
  beforeEach(() => {
    checkout = mkdtempSync(join(tmpdir(), "ui-remote-info-"));
    mkdirSync(join(checkout, "src", "commands", "ticket-mode"), { recursive: true });
  });
  afterEach(() => rmSync(checkout, { recursive: true, force: true }));
  const script = (body: string) => writeFileSync(join(checkout, "src", "commands", "ticket-mode", "remote-info-cli.ts"), body);

  it("returns its stdout, with the environment it was given", async () => {
    script('process.stdout.write(JSON.stringify({ port: 7, key: process.env.FAKE_KEY }));');
    const stdout = await runRemoteInfo(checkout, { ...process.env, FAKE_KEY: KEY })();
    expect(parseRemoteInfo(stdout)).toEqual({ port: 7, key: KEY });
  });

  it("rejects with its stderr when it exits non-zero", async () => {
    script(String.raw`process.stderr.write("ticket:remote-info: no key\n"); process.exit(1);`);
    await expect(runRemoteInfo(checkout)()).rejects.toThrow("ticket:remote-info: no key");
  });
});
