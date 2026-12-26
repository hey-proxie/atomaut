// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the instance is a real `createBoard` on 127.0.0.1 with Linear and the pool injected; ssh is a fake runner
import { test } from "node:test";
import { request as httpRequest } from "node:http";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { builtUi, pairedCookie, PERSONAL, REMOTE_KEY, ui, WORK } from "./ui-server-fixture.ts";
import type { Served } from "./ui-server-fixture.ts";
import { missingBuildPage, noBuildOf, updatingPage } from "../ui-server.ts";
import type { Connection } from "../remote-access/connections.types.ts";
import type { Closable, RawRequestOptions, RawResponse, ConnectionList, MissingBuildCase } from "./build-pages.types.ts";
import assert from "node:assert/strict";

/**
 * A fixture that is closed when its scope ends: `await using` awaits its `close`.
 * @param served the fixture, which must have `close`
 */
const disposable = <T extends Closable>(served: T): T & AsyncDisposable => Object.assign(served, { [Symbol.asyncDispose]: () => served.close() });

/**
 * What a served file's headers say of its type and how long it is kept.
 *
 * @param response the answer whose headers are read
 */
const typeAndCache = (response: Response) => ({ type: response.headers.get("content-type"), cache: response.headers.get("cache-control"), sniff: response.headers.get("x-content-type-options") });

/**
 * The page's service over a built UI, and the cookie of a browser paired with it.
 *
 * @param build the built UI, as `builtUi` makes it, whose root folder the page serves
 * @param list the connections the page is given
 */
async function pairedOverBuild(build = builtUi(), list: readonly Connection[] = [WORK]) {
  const served = await ui(list, { uiBuilds: [build.root] });
  return { ...build, served, cookie: await pairedCookie(served.base, served.local.key) };
}

function builtUiWithLink() {
  const { base, root } = builtUi();
  symlinkSync(join(base, "package.json"), join(root, "link.json"));
  return { base, root };
}

function builtUiUnreadable() {
  const { base, root } = builtUi();
  chmodSync(join(root, "_astro", "app.abc123.js"), 0o000);
  return { base, root };
}

function temporaryWithEmptyBuild() {
  const empty = temporaryDirectory("ui-next-empty-");
  mkdirSync(join(empty, "ui-build"));
  return empty;
}

test("A11-202: a paired browser is served the built page at / with no-cache and the page policy, and a route falls back to the page above it", async () => {
  const { served, cookie } = await pairedOverBuild();
  try {
    await assertBuiltPageServed(served, cookie);
  } finally {
    await served.close();
  }
});

async function assertBuiltPageServed(served: Served, cookie: string) {
  const page = await fetch(`${served.base}/`, { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.equal(await page.text(), "<!doctype html><title>Next root</title>");
  assert.deepEqual(typeAndCache(page), { type: "text/html; charset=utf-8", cache: "no-cache", sniff: "nosniff" });
  assert.match(String(page.headers.get("content-security-policy")), /script-src 'self' 'unsafe-inline'/);
  for (const [path, title] of [["/settings/", "Next settings"], ["/settings", "Next settings"], ["/settings/deep/route", "Next settings"], ["/runs/A11-1", "Next runs"], ["/boards/12", "Next root"]]) {
    const fetchResult = await fetch(`${served.base}${path}`, { headers: { cookie } });
    assert.match(await fetchResult.text(), new RegExp(`<title>${title}</title>`), path);
  }
  const head = await rawRequest(served.base, "/", { method: "HEAD", headers: { cookie } });
  assert.equal(head.status, 200);
  assert.equal(head.headers["cache-control"], "no-cache");
  assert.equal(head.body, "");
}

/**
 * A GET or HEAD over node:http, which keeps the path as written (fetch normalises `..`) and takes a Host of its own.
 *
 * @param base the page's base address
 * @param path the path requested, as written
 * @param given the request's method and headers
 * @param given.method the HTTP method, GET by default
 * @param given.headers the headers sent with the request
 */
function rawRequest(base: string, path: string, { method = "GET", headers = {} }: RawRequestOptions = {}) {
  return new Promise<RawResponse>((resolve, reject) => {
    const request = httpRequest(`${base}${path}`, { method, headers }, (response) => {
      let body = "";
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body }));
    });
    request.on("error", reject);
    request.end();
  });
}

test("A11-202: /next and what is under it is redirected to the same address without it, with its query, and never to another origin", async () => {
  const { served, cookie } = await pairedOverBuild();
  try {
    await assertNextRedirections(served, cookie);
  } finally {
    await served.close();
  }
});

async function assertNextRedirections(served: Served, cookie: string) {
  for (const [from, to] of [["/next", "/"], ["/next/", "/"], ["/next?connection=x", "/?connection=x"], ["/next/tickets", "/tickets"], ["/next/runs/A11-1?connection=x", "/runs/A11-1?connection=x"],
    ["/next/settings/plugins", "/settings/plugins"], ["/next//evil.example", "/evil.example"], ["/next/%5Cevil.example", "/%5Cevil.example"]]) await assertNextRedirect(served, cookie, [from, to]);
  const head = await rawRequest(served.base, "/next/runs", { method: "HEAD", headers: { cookie } });
  assert.deepEqual([head.status, head.headers.location], [302, "/runs"]);
  const fetchResult = await fetch(`${served.base}/nextfoo`, { headers: { cookie }, redirect: "manual" });
  assert.equal(fetchResult.status, 200, "/nextfoo is not under /next: it is a route like any other, answered with the root page");
  const post = await fetch(`${served.base}/next/tickets`, { method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: "{}" });
  assert.equal(post.status, 404, "only a read moves");
}

async function assertNextRedirect(served: Served, cookie: string, [from, to]: readonly [string, string]) {
  const moved = await fetch(`${served.base}${from}`, { headers: { cookie }, redirect: "manual" });
  assert.equal(moved.status, 302, from);
  assert.equal(moved.headers.get("location"), to, from);
  assert.equal(moved.headers.get("cache-control"), "no-store", `${from}: a redirect is not kept past the next release`);
}

test("A11-202: /next is redirected with no build too, and a call is never redirected or answered with a page", async () => {
  const empty = temporaryDirectory("ui-next-empty-");
  await using served = disposable(await ui([WORK], { uiBuilds: [join(empty, "ui-build")] }));
  await assertNoRoutesUnderNext(served);
});

async function assertNoRoutesUnderNext(served: Served) {
  const cookie = await pairedCookie(served.base, served.local.key);
  const fetchResult = await fetch(`${served.base}/next/runs`, { headers: { cookie }, redirect: "manual" });
  assert.equal(fetchResult.headers.get("location"), "/runs");
  for (const path of ["/api/next", "/api/nothing", "/c/work/nothing", "/c/work/api"]) await assertNoRouteAnswer(served, cookie, path);
}

async function assertNoRouteAnswer(served: Served, cookie: string, path: string) {
  const answer = await fetch(`${served.base}${path}`, { headers: { cookie } });
  assert.equal(answer.status, 404, path);
  assert.match(await answer.text(), /no route GET /, `${path}: the plain no-route answer, not the missing-build page`);
}

test("A11-190: a hashed asset is cached for a year, an unhashed file is not, and a missing asset is a 404 and never a page", async () => {
  const { served, cookie } = await pairedOverBuild();
  try {
    await assertHashedAndMissingAssets(served, cookie);
  } finally {
    await served.close();
  }
});

async function assertHashedAndMissingAssets(served: Served, cookie: string) {
  const asset = await fetch(`${served.base}/_astro/app.abc123.js`, { headers: { cookie } });
  assert.deepEqual(typeAndCache(asset), { type: "text/javascript; charset=utf-8", cache: "public, max-age=31536000, immutable", sniff: "nosniff" });
  assert.equal(asset.headers.get("content-security-policy"), null, "a script is not a page");
  assert.deepEqual([asset.status, await asset.text()], [200, "console.log('app');"]);
  const icon = await fetch(`${served.base}/favicon.svg`, { headers: { cookie } });
  assert.equal(icon.headers.get("content-type"), "image/svg+xml");
  assert.equal(icon.headers.get("cache-control"), "no-cache", "its name does not change when its content does");
  for (const path of ["/_astro/gone.js", "/_astro/", "/missing.png", "/board-view.js", "/label-filters.js"]) await assertGoneAsset(served, cookie, path);
}

async function assertGoneAsset(served: Served, cookie: string, path: string) {
  const gone = await fetch(`${served.base}${path}`, { headers: { cookie } });
  assert.equal(gone.status, 404, path);
  assert.equal(gone.headers.get("content-type"), "text/plain; charset=utf-8", path);
  assert.equal(await gone.text(), "not found", path);
}

test("A11-190: a path out of the build, plain or encoded, and a link out of it, is a 404 that holds none of the file", async () => {
  const { root } = builtUiWithLink();
  await using served = disposable(await ui([WORK], { uiBuilds: [root] }));
  const cookie = await pairedCookie(served.base, served.local.key);
  for (const path of ["/%2e%2e/package.json", "/..%2fpackage.json", "/..%2f..%2fpackage.json", "/_astro/..%2f..%2fpackage.json", "/link.json", "/a%00b"]) await assertNoLinkedFileHeld(served, cookie, path);
});

async function assertNoLinkedFileHeld(served: Served, cookie: string, path: string) {
  const answer = await rawRequest(served.base, path, { headers: { cookie } });
  assert.equal(answer.status, 404, path);
  assert.equal(answer.body.includes("not the build's"), false, path);
}

test("A11-202: the pairing guards every page: an unpaired browser gets the pairing page, an unpaired asset or call gets 401, the key and a paired session are served, another Host is refused", async () => {
  const { root } = builtUi();
  await using served = disposable(await ui([WORK], { uiBuilds: [root] }));
  await assertGuardsEveryPage(served);
});

async function assertGuardsEveryPage(served: Served) {
  for (const path of ["/", "/tickets", "/runs/A11-1", "/settings/plugins", "/next/tickets"]) await assertPairingPageFor(served, path);
  for (const path of ["/_astro/app.abc123.js", "/favicon.svg", "/board-view.js", "/api/connections", "/c/work/api/queue", "/api/nothing"]) {
    const fetchResult = await fetch(`${served.base}${path}`);
    assert.equal(fetchResult.status, 401, `${path}: nothing but a page is shown before pairing`);
  }
  const fetchResultNext = await fetch(`${served.base}/_astro/app.abc123.js`, { headers: { cookie: "ticket_session=nope" } });
  assert.equal(fetchResultNext.status, 401);
  const fetchResultLater = await fetch(`${served.base}/`, { headers: { "x-ticket-token": "wrong" } });
  assert.match(await fetchResultLater.text(), /<title>Pair this browser<\/title>/, "a wrong key is not paired");
  const rawRequestResult = await rawRequest(served.base, "/", { method: "HEAD" });
  assert.equal(rawRequestResult.status, 401, "a HEAD is not a pairing page");
  const keyed = await fetch(`${served.base}/`, { headers: { "x-ticket-token": served.local.key } });
  assert.match(await keyed.text(), /<title>Next root<\/title>/, "the board key is served the page");
  const cookie = await pairedCookie(served.base, served.local.key);
  const fetchResultLast = await fetch(`${served.base}/`, { headers: { cookie } });
  assert.match(await fetchResultLast.text(), /<title>Next root<\/title>/);
  const rebound = await rawRequest(served.base, "/", { headers: { cookie, host: "evil.example" } });
  assert.equal(rebound.status, 403);
  assert.equal(rebound.body.includes("Next root"), false);
  const post = await fetch(`${served.base}/`, { method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: "{}" });
  assert.equal(post.status, 404, "only a read is a page");
}

async function assertPairingPageFor(served: Served, path: string) {
  const unpaired = await fetch(`${served.base}${path}`);
  assert.equal(unpaired.status, 200, path);
  assert.match(await unpaired.text(), /<title>Pair this browser<\/title>/, path);
}

test("A11-202: with the same paired session, the page and a remote instance's calls are both answered, through the routes the board uses", async () => {
  const { served, cookie } = await pairedOverBuild(builtUi(), [WORK, PERSONAL]);
  try {
    await assertBuildAndInstanceCallsTogether(served, cookie);
  } finally {
    await served.close();
  }
});

async function assertBuildAndInstanceCallsTogether(served: Served, cookie: string) {
  const fetchResultAgain = await fetch(`${served.base}/`, { headers: { cookie } });
  assert.match(await fetchResultAgain.text(), /<title>Next root<\/title>/);
  const fetchResultFinal = await fetch(`${served.base}/api/connections`, { headers: { cookie } });
  const list = await fetchResultFinal.json() as ConnectionList;
  assert.deepEqual(list.connections.map(({ name }) => name), ["work", "personal"]);
  const remote = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
  assert.equal(remote.status, 200);
  assert.deepEqual(served.forwarded, [{ path: "/api/queue", key: REMOTE_KEY, host: "127.0.0.1:4747" }], "the remote instance's own key went on, not the browser's session");
  const assetResponse = await fetch(`${served.base}/_astro/app.abc123.js`, { headers: { cookie } });
  assert.equal(assetResponse.status, 200);
  assert.equal(served.ssh.ran.flat().join(" ").includes(REMOTE_KEY), false);
}

test("A11-202: with no build, every page answers a plain 503 page that says the build is missing and how to get it, and the instance calls still answer", async () => {
  const empty = temporaryWithEmptyBuild();
  const candidates = [join(empty, "ui-build"), join(empty, "ui", "dist")];
  await using served = disposable(await ui([WORK], { uiBuilds: candidates, noBuild: "missing" }));
  await assertNoBuildAnswers(served, candidates);
});

async function assertNoBuildAnswers(served: Served, candidates: string[]) {
  const cookie = await pairedCookie(served.base, served.local.key);
  for (const path of ["/", "/tickets", "/settings/", "/runs/A11-1", "/_astro/app.abc123.js"]) await assertMissingBuildAnswer(served, cookie, { path, build: candidates[0] });
  const connectionsResponse = await fetch(`${served.base}/api/connections`, { headers: { cookie } });
  const list = await connectionsResponse.json() as ConnectionList;
  assert.deepEqual(list.connections.map(({ name }) => name), ["work"], "the connections are answered with no build");
  const instanceResponse = await fetch(`${served.base}/c/work/api/tickets`, { headers: { cookie } });
  assert.equal(instanceResponse.status, 200, "so is a call to an instance");
  const pairingResponse = await fetch(`${served.base}/`);
  assert.match(await pairingResponse.text(), /<title>Pair this browser<\/title>/, "an unpaired browser is still asked to pair first");
}

async function assertMissingBuildAnswer(served: Served, cookie: string, { path, build }: MissingBuildCase) {
  const answer = await fetch(`${served.base}${path}`, { headers: { cookie }, redirect: "manual" });
  assert.equal(answer.status, 503, path);
  assert.equal(answer.headers.get("content-type"), "text/html; charset=utf-8", path);
  assert.equal(answer.headers.get("cache-control"), "no-store", path);
  assert.equal(answer.headers.get("content-security-policy"), "default-src 'none'; style-src 'unsafe-inline'", path);
  const text = await answer.text();
  assert.match(text, /The UI build is missing/);
  assert.match(text, /pnpm ui:build/);
  assert.match(text, /install\.sh/);
  assert.equal(text.includes(build), true, "it names where it looked");
  assert.doesNotMatch(text, /\n\s+at |Error:|node_modules/, "no stack trace");
}

test("2026-10-26: each Updating answer asks the board to fetch its build, and a served build asks nothing", async () => {
  await assertUpdatingAsksHeal();
  await assertServedBuildAsksNothing();
});

async function assertUpdatingAsksHeal() {
  let asked = 0;
  const uiBuild = join(temporaryDirectory("ui-heal-"), "ui-build");
  await using unbuilt = disposable(await ui([WORK], { uiBuilds: [uiBuild], noBuild: "updating", healBuild: () => { asked += 1; } }));
  await answersFor(unbuilt, ["/", "/tickets"]);
  assert.equal(asked, 2, "both Updating answers asked (the real heal throttles itself to once a minute)");
}

async function assertServedBuildAsksNothing() {
  let served = 0;
  await using built = disposable(await ui([WORK], { uiBuilds: [builtUi().root], noBuild: "updating", healBuild: () => { served += 1; } }));
  await answersFor(built, ["/"]);
  assert.equal(served, 0);
}

/**
 * What a paired browser is answered with for each of `paths`: the response and its text.
 *
 * @param served the page's service, as `ui` returns it
 * @param paths the paths asked for, in order
 */
async function answersFor(served: Awaited<ReturnType<typeof ui>>, paths: readonly string[]) {
  const cookie = await pairedCookie(served.base, served.local.key);
  return Promise.all(paths.map(async (path) => {
    const answer = await fetch(`${served.base}${path}`, { headers: { cookie }, redirect: "manual" });
    return { path, answer, text: await answer.text(), cookie };
  }));
}

test("A11-284: a release install with no build answers the Updating page, a 503 that reloads itself, and never the missing-build page; the instance calls still answer", async () => {
  const uiBuild = join(temporaryDirectory("ui-updating-"), "ui-build");
  await using served = disposable(await ui([WORK], { uiBuilds: [uiBuild], noBuild: "updating" }));
  await assertUpdatingPages(served);
});

async function assertUpdatingPages(served: Served) {
  const answers = await answersFor(served, ["/", "/tickets", "/runs/A11-1", "/_astro/app.abc123.js"]);
  for (const { path, answer, text } of answers) assertUpdatingAnswer(path, answer, text);
  const fetchResult = await fetch(`${served.base}/c/work/api/tickets`, { headers: { cookie: answers[0].cookie } });
  assert.equal(fetchResult.status, 200, "a call to an instance is answered");
}

function assertUpdatingAnswer(path: string, answer: Response, text: string) {
  assert.deepEqual([answer.status, answer.headers.get("retry-after"), answer.headers.get("cache-control")], [503, "5", "no-store"], path);
  assert.match(text, /<meta http-equiv="refresh" content="5">/, path);
  assert.match(text, /<h1>Updating Atomaut<\/h1>/, path);
  assert.doesNotMatch(text, /The UI build is missing|pnpm ui:build/, `${path}: never the error page`);
}

test("A11-284: no build is the Updating page only in a release folder whose release declares a UI build; a release without one, a main folder and a checkout say it is missing", () => {
  const tool = temporaryDirectory("ui-nobuild-");
  const folder = (name: string, manifest: object) => {
    mkdirSync(join(tool, "versions", name), { recursive: true });
    writeFileSync(join(tool, "versions", name, "package.json"), JSON.stringify(manifest));
    return join(tool, "versions", name);
  };
  const ships = { atomaut: { shipsUiBuild: true } };
  assert.equal(noBuildOf(folder("v0.3.0", ships)), "updating");
  assert.equal(noBuildOf(folder("v0.2.0", {})), "missing", "a release before the marker will never have a build");
  assert.equal(noBuildOf(folder("main-abc12345", ships)), "missing");
  assert.equal(noBuildOf(temporaryDirectory("ui-checkout-")), "missing");
});

test("A11-284: the Updating page names the version the board is moving to, escaped, and has no controls", () => {
  const page = updatingPage("v0.2.0");
  assert.match(page, /The board is moving to v0\.2\.0 and is fetching its UI\. This page reloads itself every few seconds\./);
  assert.doesNotMatch(page, /<(a|button|input|form|script)\b/);
  assert.equal(updatingPage("<b>x</b>").includes("<b>"), false);
  assert.match(updatingPage(null), /The board is updating and is fetching its UI\./);
});

test("A11-190: a file that cannot be read is a plain 404, never a stack trace", { skip: process.getuid?.() === 0 && "root reads any file" }, async () => {
  const { base, root } = builtUiUnreadable();
  const { served, cookie } = await pairedOverBuild({ base, root });
  try {
    await assertUnreadableAssetIs404(served, cookie);
  } finally {
    await served.close();
  }
});

async function assertUnreadableAssetIs404(served: Served, cookie: string) {
  const answer = await fetch(`${served.base}/_astro/app.abc123.js`, { headers: { cookie } });
  assert.equal(answer.status, 404);
  assert.equal(await answer.text(), "not found");
}

test("A11-190: the missing-build page shows each directory as text, never as markup", () => {
  const page = missingBuildPage(["/v/<b>x</b>&\"y", "/v/ui/dist"]);
  assert.match(page, /<code>\/v\/&#60;b&#62;x&#60;\/b&#62;&#38;&#34;y<\/code>/);
  assert.equal(page.includes("<b>"), false);
  assert.match(page, /<code>\/v\/ui\/dist<\/code>/);
});
