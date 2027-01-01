import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { request as httpRequest, type ServerResponse } from "node:http";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { pairedCookie, ui, WORK } from "../ui-server-fixture.ts";
import { ICON_FILES, sendIcon } from "./icon-files.ts";

/** Every path an unpaired browser is sent a file on, written out here so that a new one is a change to this test. */
const PUBLIC: ReadonlyArray<readonly [string, string]> = [
  ["/favicon.ico", "image/x-icon"],
  ["/favicon.svg", "image/svg+xml"],
  ["/apple-touch-icon.png", "image/png"],
  ["/icon-192.png", "image/png"],
  ["/icon-512.png", "image/png"],
  ["/manifest.webmanifest", "application/manifest+json"],
];

const STILL_GUARDED = ["/_astro/app.abc123.js", "/icon-64.png", "/favicon.png", "/icons/favicon.svg", "/%66avicon.svg", "/api/connections", "/c/work/api/queue"];

/** The page's service with no build at all, which the icons must answer over. */
const unbuilt = () => ui([WORK], { uiBuilds: [join(temporaryDirectory("ui-icons-"), "ui-build")] });

/**
 * The status of a GET of `path` sent with a `Host` of its own, which fetch does not allow.
 * @param base the page's base address
 * @param path the path asked for
 * @param host the `Host` header sent
 */
const statusForHost = (base: string, path: string, host: string) => new Promise<number>((resolve, reject) => {
  httpRequest(`${base}${path}`, { headers: { host } }, (response) => { response.resume(); resolve(response.statusCode ?? 0); }).on("error", reject).end();
});

/**
 * One icon is sent to a browser with no cookie, to a GET with its bytes and to a HEAD without them.
 * @param base the page's base address
 * @param path the icon's path
 * @param type the type it is sent as
 */
async function assertSentUnpaired(base: string, path: string, type: string) {
  for (const method of ["GET", "HEAD"]) await assertSentTo(method, `${base}${path}`, type);
}

/**
 * One read of an icon is answered with its type, uncached, and with bytes only for a GET.
 * @param method GET or HEAD
 * @param address the icon's address
 * @param type the type it is sent as
 */
async function assertSentTo(method: string, address: string, type: string) {
  const answer = await fetch(address, { method });
  const body = await answer.arrayBuffer();
  assert.deepEqual([answer.status, answer.headers.get("content-type"), answer.headers.get("cache-control"), answer.headers.get("x-content-type-options")], [200, type, "no-cache", "nosniff"], `${method} ${address}`);
  assert.equal(body.byteLength > 0, method === "GET", `${method} ${address}`);
  const file = readFileSync(new URL(`.${new URL(address).pathname}`, import.meta.url));
  assert.equal(Number(answer.headers.get("content-length")), file.length, address);
  if (method === "GET") assert.deepEqual(Buffer.from(body), file, address);
}

/**
 * The status an unpaired GET of `address` is answered with.
 * @param address the address asked for
 * @param init how it is asked
 */
async function statusOf(address: string, init?: RequestInit) {
  const answer = await fetch(address, init);
  return answer.status;
}

test("HEY-657: exactly these six paths answer an unpaired GET and HEAD, with no build", async () => {
  await using served = await unbuilt();
  assert.deepEqual(ICON_FILES.keys().toArray(), PUBLIC.map(([path]) => path));
  for (const [path, type] of PUBLIC) await assertSentUnpaired(served.base, path, type);
});

test("HEY-657: nothing else answers unpaired: other files, near misses of an icon's path, a write to one, and another Host", async () => {
  await using served = await unbuilt();
  for (const path of STILL_GUARDED) assert.equal(await statusOf(`${served.base}${path}`), 401, path);
  assert.equal(await statusOf(`${served.base}/favicon.svg`, { method: "POST" }), 401);
  const under = await fetch(`${served.base}/favicon.svg/x`);
  assert.match(await under.text(), /<title>Pair this browser<\/title>/, "a path under an icon's is a page address like any other, answered with the pairing page and never the icon");
  assert.equal(await statusForHost(served.base, "/favicon.svg", "evil.example"), 403);
});

test("HEY-657: a paired browser gets the same icon as an unpaired one", async () => {
  await using served = await unbuilt();
  const cookie = await pairedCookie(served.base, served.local.key);
  const paired = await fetch(`${served.base}/favicon.svg`, { headers: { cookie } });
  const unpaired = await fetch(`${served.base}/favicon.svg`);
  assert.equal(paired.status, 200);
  assert.equal(await paired.text(), await unpaired.text());
});

test("HEY-657: an icon whose file cannot be read is a plain 404", async () => {
  const sent: unknown[] = [];
  const record = (value: unknown): void => { sent.push(value); };
  const response = { writeHead: record, end: record };
  await sendIcon(response as unknown as ServerResponse, "/no-such-icon");
  assert.deepEqual(sent, [404, "not found"]);
});
