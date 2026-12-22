/**
 * Split out of `src/ticket-mode/ui-server.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { missingBuildPage, noBuildOf, updatingPage } from "./ui-server.ts";

import {
  PERSONAL, REMOTE_KEY, WORK, answersFor, builtUi, pairedCookie, pairedOverBuild, rawRequest,
  typeAndCache, ui,
} from "./ui-server.test.support.ts";

test("A11-202: /next and what is under it is redirected to the same address without it, with its query, and never to another origin", async () => {
  const { served, cookie } = await pairedOverBuild();
  try {
    for (const [from, to] of [["/next", "/"], ["/next/", "/"], ["/next?connection=x", "/?connection=x"], ["/next/tickets", "/tickets"], ["/next/runs/A11-1?connection=x", "/runs/A11-1?connection=x"],
      ["/next/settings/plugins", "/settings/plugins"], ["/next//evil.example", "/evil.example"], ["/next/%5Cevil.example", "/%5Cevil.example"]]) {
      const moved = await fetch(`${served.base}${from}`, { headers: { cookie }, redirect: "manual" });
      assert.equal(moved.status, 302, from);
      assert.equal(moved.headers.get("location"), to, from);
      assert.equal(moved.headers.get("cache-control"), "no-store", `${from}: a redirect is not kept past the next release`);
    }
    const head = await rawRequest(served.base, "/next/runs", { method: "HEAD", headers: { cookie } });
    assert.deepEqual([head.status, head.headers.location], [302, "/runs"]);
    assert.equal((await fetch(`${served.base}/nextfoo`, { headers: { cookie }, redirect: "manual" })).status, 200, "/nextfoo is not under /next: it is a route like any other, answered with the root page");
    const post = await fetch(`${served.base}/next/tickets`, { method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(post.status, 404, "only a read moves");
  } finally {
    await served.close();
  }
});

test("A11-202: /next is redirected with no build too, and a call is never redirected or answered with a page", async () => {
  const empty = tmpDir("ui-next-empty-");
  const served = await ui([WORK], { uiBuilds: [join(empty, "ui-build")] });
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    assert.equal((await fetch(`${served.base}/next/runs`, { headers: { cookie }, redirect: "manual" })).headers.get("location"), "/runs");
    for (const path of ["/api/next", "/api/nothing", "/c/work/nothing", "/c/work/api"]) {
      const answer = await fetch(`${served.base}${path}`, { headers: { cookie } });
      assert.equal(answer.status, 404, path);
      assert.match(await answer.text(), /no route GET /, `${path}: the plain no-route answer, not the missing-build page`);
    }
  } finally {
    await served.close();
  }
});

test("A11-190: a hashed asset is cached for a year, an unhashed file is not, and a missing asset is a 404 and never a page", async () => {
  const { served, cookie } = await pairedOverBuild();
  try {
    const asset = await fetch(`${served.base}/_astro/app.abc123.js`, { headers: { cookie } });
    assert.deepEqual(typeAndCache(asset), { type: "text/javascript; charset=utf-8", cache: "public, max-age=31536000, immutable", sniff: "nosniff" });
    assert.equal(asset.headers.get("content-security-policy"), null, "a script is not a page");
    assert.deepEqual([asset.status, await asset.text()], [200, "console.log('app');"]);
    const icon = await fetch(`${served.base}/favicon.svg`, { headers: { cookie } });
    assert.equal(icon.headers.get("content-type"), "image/svg+xml");
    assert.equal(icon.headers.get("cache-control"), "no-cache", "its name does not change when its content does");
    for (const path of ["/_astro/gone.js", "/_astro/", "/missing.png", "/board-view.js", "/label-filters.js"]) {
      const gone = await fetch(`${served.base}${path}`, { headers: { cookie } });
      assert.equal(gone.status, 404, path);
      assert.equal(gone.headers.get("content-type"), "text/plain; charset=utf-8", path);
      assert.equal(await gone.text(), "not found", path);
    }
  } finally {
    await served.close();
  }
});

test("A11-190: a path out of the build, plain or encoded, and a link out of it, is a 404 that holds none of the file", async () => {
  const { base, root } = builtUi();
  symlinkSync(join(base, "package.json"), join(root, "link.json"));
  const served = await ui([WORK], { uiBuilds: [root] });
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    for (const path of ["/%2e%2e/package.json", "/..%2fpackage.json", "/..%2f..%2fpackage.json", "/_astro/..%2f..%2fpackage.json", "/link.json", "/a%00b"]) {
      const answer = await rawRequest(served.base, path, { headers: { cookie } });
      assert.equal(answer.status, 404, path);
      assert.equal(answer.body.includes("not the build's"), false, path);
    }
  } finally {
    await served.close();
  }
});

test("A11-202: the pairing guards every page: an unpaired browser gets the pairing page, an unpaired asset or call gets 401, the key and a paired session are served, another Host is refused", async () => {
  const { root } = builtUi();
  const served = await ui([WORK], { uiBuilds: [root] });
  try {
    for (const path of ["/", "/tickets", "/runs/A11-1", "/settings/plugins", "/next/tickets"]) {
      const unpaired = await fetch(`${served.base}${path}`);
      assert.equal(unpaired.status, 200, path);
      assert.match(await unpaired.text(), /<title>Pair this browser<\/title>/, path);
    }
    for (const path of ["/_astro/app.abc123.js", "/favicon.svg", "/board-view.js", "/api/connections", "/c/work/api/queue", "/api/nothing"]) {
      assert.equal((await fetch(`${served.base}${path}`)).status, 401, `${path}: nothing but a page is shown before pairing`);
    }
    assert.equal((await fetch(`${served.base}/_astro/app.abc123.js`, { headers: { cookie: "ticket_session=nope" } })).status, 401);
    assert.match(await (await fetch(`${served.base}/`, { headers: { "x-ticket-token": "wrong" } })).text(), /<title>Pair this browser<\/title>/, "a wrong key is not paired");
    assert.equal((await rawRequest(served.base, "/", { method: "HEAD" })).status, 401, "a HEAD is not a pairing page");
    const keyed = await fetch(`${served.base}/`, { headers: { "x-ticket-token": served.local.key } });
    assert.match(await keyed.text(), /<title>Next root<\/title>/, "the board key is served the page");
    const cookie = await pairedCookie(served.base, served.local.key);
    assert.match(await (await fetch(`${served.base}/`, { headers: { cookie } })).text(), /<title>Next root<\/title>/);
    const rebound = await rawRequest(served.base, "/", { headers: { cookie, host: "evil.example" } });
    assert.equal(rebound.status, 403);
    assert.equal(rebound.body.includes("Next root"), false);
    const post = await fetch(`${served.base}/`, { method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(post.status, 404, "only a read is a page");
  } finally {
    await served.close();
  }
});

test("A11-202: with the same paired session, the page and a remote instance's calls are both answered, through the routes the board uses", async () => {
  const { served, cookie } = await pairedOverBuild(builtUi(), [WORK, PERSONAL]);
  try {
    assert.match(await (await fetch(`${served.base}/`, { headers: { cookie } })).text(), /<title>Next root<\/title>/);
    const list = await (await fetch(`${served.base}/api/connections`, { headers: { cookie } })).json() as { connections: { name: string }[] };
    assert.deepEqual(list.connections.map(({ name }) => name), ["work", "personal"]);
    const remote = await fetch(`${served.base}/c/personal/api/queue`, { headers: { cookie } });
    assert.equal(remote.status, 200);
    assert.deepEqual(served.forwarded, [{ path: "/api/queue", key: REMOTE_KEY, host: "127.0.0.1:4747" }], "the remote instance's own key went on, not the browser's session");
    assert.equal((await fetch(`${served.base}/_astro/app.abc123.js`, { headers: { cookie } })).status, 200);
    assert.equal(served.ssh.ran.flat().join(" ").includes(REMOTE_KEY), false);
  } finally {
    await served.close();
  }
});

test("A11-202: with no build, every page answers a plain 503 page that says the build is missing and how to get it, and the instance calls still answer", async () => {
  const empty = tmpDir("ui-next-empty-");
  mkdirSync(join(empty, "ui-build"));
  const candidates = [join(empty, "ui-build"), join(empty, "ui", "dist")];
  const served = await ui([WORK], { uiBuilds: candidates, noBuild: "missing" });
  try {
    const cookie = await pairedCookie(served.base, served.local.key);
    for (const path of ["/", "/tickets", "/settings/", "/runs/A11-1", "/_astro/app.abc123.js"]) {
      const answer = await fetch(`${served.base}${path}`, { headers: { cookie }, redirect: "manual" });
      assert.equal(answer.status, 503, path);
      assert.equal(answer.headers.get("content-type"), "text/html; charset=utf-8", path);
      assert.equal(answer.headers.get("cache-control"), "no-store", path);
      assert.equal(answer.headers.get("content-security-policy"), "default-src 'none'; style-src 'unsafe-inline'", path);
      const text = await answer.text();
      assert.match(text, /The UI build is missing/);
      assert.match(text, /pnpm ui:build/);
      assert.match(text, /install\.sh/);
      assert.equal(text.includes(candidates[0]), true, "it names where it looked");
      assert.doesNotMatch(text, /\n\s+at |Error:|node_modules/, "no stack trace");
    }
    const list = await (await fetch(`${served.base}/api/connections`, { headers: { cookie } })).json() as { connections: { name: string }[] };
    assert.deepEqual(list.connections.map(({ name }) => name), ["work"], "the connections are answered with no build");
    assert.equal((await fetch(`${served.base}/c/work/api/tickets`, { headers: { cookie } })).status, 200, "so is a call to an instance");
    assert.match(await (await fetch(`${served.base}/`)).text(), /<title>Pair this browser<\/title>/, "an unpaired browser is still asked to pair first");
  } finally {
    await served.close();
  }
});

test("2026-10-26: each Updating answer asks the board to fetch its build, and a served build asks nothing", async () => {
  let asked = 0;
  const unbuilt = await ui([WORK], { uiBuilds: [join(tmpDir("ui-heal-"), "ui-build")], noBuild: "updating", healBuild: () => { asked += 1; } });
  try {
    await answersFor(unbuilt, ["/", "/tickets"]);
    assert.equal(asked, 2, "both Updating answers asked (the real heal throttles itself to once a minute)");
  } finally {
    await unbuilt.close();
  }
  let served = 0;
  const built = await ui([WORK], { uiBuilds: [builtUi().root], noBuild: "updating", healBuild: () => { served += 1; } });
  try {
    await answersFor(built, ["/"]);
    assert.equal(served, 0);
  } finally {
    await built.close();
  }
});

test("A11-284: a release install with no build answers the Updating page, a 503 that reloads itself, and never the missing-build page; the instance calls still answer", async () => {
  const served = await ui([WORK], { uiBuilds: [join(tmpDir("ui-updating-"), "ui-build")], noBuild: "updating" });
  try {
    const answers = await answersFor(served, ["/", "/tickets", "/runs/A11-1", "/_astro/app.abc123.js"]);
    for (const { path, answer, text } of answers) {
      assert.deepEqual([answer.status, answer.headers.get("retry-after"), answer.headers.get("cache-control")], [503, "5", "no-store"], path);
      assert.match(text, /<meta http-equiv="refresh" content="5">/, path);
      assert.match(text, /<h1>Updating Atomaut<\/h1>/, path);
      assert.doesNotMatch(text, /The UI build is missing|pnpm ui:build/, `${path}: never the error page`);
    }
    assert.equal((await fetch(`${served.base}/c/work/api/tickets`, { headers: { cookie: answers[0].cookie } })).status, 200, "a call to an instance is answered");
  } finally {
    await served.close();
  }
});

test("A11-284: no build is the Updating page only in a release folder whose release declares a UI build; a release without one, a main folder and a checkout say it is missing", () => {
  const tool = tmpDir("ui-nobuild-");
  const folder = (name: string, manifest: object) => {
    mkdirSync(join(tool, "versions", name), { recursive: true });
    writeFileSync(join(tool, "versions", name, "package.json"), JSON.stringify(manifest));
    return join(tool, "versions", name);
  };
  const ships = { atomaut: { shipsUiBuild: true } };
  assert.equal(noBuildOf(folder("v0.3.0", ships)), "updating");
  assert.equal(noBuildOf(folder("v0.2.0", {})), "missing", "a release before the marker will never have a build");
  assert.equal(noBuildOf(folder("main-abc12345", ships)), "missing");
  assert.equal(noBuildOf(tmpDir("ui-checkout-")), "missing");
});

test("A11-284: the Updating page names the version the board is moving to, escaped, and has no controls", () => {
  const page = updatingPage("v0.2.0");
  assert.match(page, /The board is moving to v0\.2\.0 and is fetching its UI\. This page reloads itself every few seconds\./);
  assert.doesNotMatch(page, /<(a|button|input|form|script)\b/);
  assert.equal(updatingPage("<b>x</b>").includes("<b>"), false);
  assert.match(updatingPage(null), /The board is updating and is fetching its UI\./);
});

test("A11-190: a file that cannot be read is a plain 404, never a stack trace", { skip: process.getuid?.() === 0 && "root reads any file" }, async () => {
  const { base, root } = builtUi();
  chmodSync(join(root, "_astro", "app.abc123.js"), 0o000);
  const { served, cookie } = await pairedOverBuild({ base, root });
  try {
    const answer = await fetch(`${served.base}/_astro/app.abc123.js`, { headers: { cookie } });
    assert.equal(answer.status, 404);
    assert.equal(await answer.text(), "not found");
  } finally {
    await served.close();
  }
});

test("A11-190: the missing-build page shows each directory as text, never as markup", () => {
  const page = missingBuildPage(["/v/<b>x</b>&\"y", "/v/ui/dist"]);
  assert.match(page, /<code>\/v\/&#60;b&#62;x&#60;\/b&#62;&#38;&#34;y<\/code>/);
  assert.equal(page.includes("<b>"), false);
  assert.match(page, /<code>\/v\/ui\/dist<\/code>/);
});
