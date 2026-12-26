// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- nothing here reaches `gh`, `tailscale`, `systemctl` or GitHub: the server listens on loopback at an ephemeral port over a temporary directory. a11ign/agent-org#1159: THE TRACE PAGES' SERVER, pinned by running it. The requests go through `node:http` with the path written as sent, because `fetch` would collapse a `%2e%2e` segment before it reached the server, and the traversal cases are the point of the test.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { LOOPBACK, serveTracePages, TRACE_PAGES_PORT } from "./trace-publish-serve-program.ts";
import type { AddressOf, Listening, PortOf, Reply } from "./trace-publish-serve.types.ts";

const base = mkdtempSync(join(tmpdir(), "trace-publish-serve-"));
const root = join(base, "trace-pages");
const secret = join(base, "secret.txt");
const INDEX = "<!doctype html><title>index</title>\n";
const ROW = "<!doctype html><title>row 5216</title>\n";
const listening = {} as Listening;

before(async () => {
  mkdirSync(join(root, "sub"), { recursive: true });
  writeFileSync(join(root, "index.html"), INDEX);
  writeFileSync(join(root, "row-5216.html"), ROW);
  writeFileSync(join(root, "sub", "page.html"), "not listed\n");
  writeFileSync(secret, "top secret\n");
  symlinkSync(secret, join(root, "link.html"));
  symlinkSync(join(root, "row-5216.html"), join(root, "inside.html"));
  listening.server = await serveTracePages({ root, port: 0 });
  listening.port = (listening.server.address() as PortOf).port;
});

after(() => {
  listening.server.close();
  rmSync(base, { recursive: true, force: true });
});

test("POSITIVE CONTROL: `/` answers index.html byte for byte, as HTML, with nosniff", async () => {
  const reply = await send("GET", "/", listening.port);
  assert.equal(reply.status, 200);
  assert.equal(reply.headers["content-type"], "text/html; charset=utf-8");
  assert.equal(reply.headers["x-content-type-options"], "nosniff");
  assert.equal(reply.body, INDEX);
});

test("a row page is served by its own name, byte for byte", async () => {
  const reply = await send("GET", "/row-5216.html", listening.port);
  assert.equal(reply.status, 200);
  assert.equal(reply.body, ROW);
});

test("HEAD answers the same headers, with the file's length and no body", async () => {
  const reply = await send("HEAD", "/row-5216.html", listening.port);
  assert.equal(reply.status, 200);
  const rowSize = statSync(join(root, "row-5216.html")).size;
  assert.equal(reply.headers["content-length"], String(rowSize));
  assert.equal(reply.body, "");
});

test("every method but GET and HEAD is refused 405 and says what it allows", async () => {
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) await assertMethodRefused(method);
});

async function assertMethodRefused(method: string) {
  const reply = await send(method, "/index.html", listening.port);
  assert.equal(reply.status, 405, `${method} is refused`);
  assert.equal(reply.headers.allow, "GET, HEAD");
  assert.equal(reply.body, "", `${method} answers with no body`);
}

test("NO LISTING: a directory's own URL is 404, with a trailing slash or without, and its files are not named", async () => {
  assert.equal(await statusOf("/sub/", listening.port), 404, "the directory with a trailing slash");
  assert.equal(await statusOf("/sub", listening.port), 404, "the directory without one");
  assert.equal(await statusOf("/sub/page.html", listening.port), 200, "a file under it is still a file");
});

test("a path that leaves the directory is 404 though the file it names exists (`..` and escaped `..`)", async () => {
  assert.equal(readFileSync(secret, "utf8"), "top secret\n", "POSITIVE CONTROL: the target exists, so a 404 is the guard's");
  for (const path of ["/..%2fsecret.txt", "/..%2Fsecret.txt", "/sub/..%2F..%2Fsecret.txt", "/%2e%2e%2fsecret.txt"]) await assertPathRefused(path);
});

async function assertPathRefused(path: string) {
  const reply = await send("GET", path, listening.port);
  assert.equal(reply.status, 404, `${path} is refused`);
  assert.equal(reply.body, "", `${path} leaks nothing`);
}

test("a symlink whose target lies outside the directory is 404; one that stays inside is served", async () => {
  assert.equal(await statusOf("/link.html", listening.port), 404, "the link to the secret");
  const inside = await send("GET", "/inside.html", listening.port);
  assert.equal(inside.status, 200, "POSITIVE CONTROL: a link that stays inside is followed");
  assert.equal(inside.body, ROW);
});

test("a name with a NUL byte, and a missing file, are 404", async () => {
  assert.equal(await statusOf("/row-1.html%00.txt", listening.port), 404);
  assert.equal(await statusOf("/row-9999.html", listening.port), 404);
});

test("the server listens on loopback only, and the port the tailnet mount proxies to is 8788", () => {
  assert.equal(listening.server.address() && (listening.server.address() as AddressOf).address, LOOPBACK);
  assert.equal(TRACE_PAGES_PORT, 8788);
});

test("a directory that does not exist yet answers 404 to everything and does not stop the server", async () => {
  const absent = await serveTracePages({ root: join(base, "not-yet-published"), port: 0 });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the using declaration closes the server when the test ends, and nothing reads it
  using _closeAbsent = { [Symbol.dispose]: () => absent.close() };
  await assertAbsentAnswers404(absent);
});

async function assertAbsentAnswers404(absent: Server) {
  const absentPort = (absent.address() as PortOf).port;
  assert.equal(await statusOf("/", absentPort), 404, "no index, no directory: nothing to answer");
  assert.equal(await statusOf("/row-5216.html", absentPort), 404);
}

/**
 * The status of one GET of `path` at `port`.
 * @param path the path to ask for
 * @param port the port of the server to ask
 */
async function statusOf(path: string, port: number): Promise<number> {
  const reply = await send("GET", path, port);
  return reply.status;
}

/**
 * One request with the path exactly as written, and the whole reply. It goes through node:http, not fetch, because fetch would collapse a `%2e%2e` segment before the server saw it.
 * @param method the HTTP method
 * @param path the path, as it is to be sent
 * @param port the port of the server to ask
 */
function send(method: string, path: string, port: number): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const request_ = request({ host: LOOPBACK, port, method, path }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => { chunks.push(chunk); });
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    request_.on("error", reject);
    request_.end();
  });
}
