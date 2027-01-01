import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { PAGE_CSP, SERVICE_PAGE_CSP } from "../build-serving.ts";
import { endedPage, missingBuildPage, updatingPage } from "../pages.ts";
import { pairedCookie, ui, WORK } from "../ui-server-fixture.ts";

const SERVICE_LINKS = [
  '<link rel="icon" href="/favicon.ico" sizes="32x32">',
  '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
];
const PAIR_LINKS = [...SERVICE_LINKS, '<link rel="manifest" href="/manifest.webmanifest">', '<meta name="apple-mobile-web-app-title" content="atomaut">'];

/**
 * The icon tags of a page, in the order it names them.
 * @param html the page
 */
const iconTags = (html: string) => html.match(/<link rel="(?:icon|apple-touch-icon|manifest)"[^>]*>|<meta name="apple-mobile-web-app-title"[^>]*>/g) ?? [];

test("HEY-657: the pairing page names every icon and the home screen's name, shows the mark as decoration, and its policy allows the images", async () => {
  await using served = await ui([WORK]);
  const answer = await fetch(`${served.base}/`);
  const page = await answer.text();
  assert.deepEqual(iconTags(page), PAIR_LINKS);
  assert.match(page, /<img class="mark" src="\/favicon\.svg" alt="" width="32" height="32">/);
  assert.equal(answer.headers.get("content-security-policy"), PAGE_CSP);
  assert.match(PAGE_CSP, /img-src 'self'/);
});

test("HEY-657: the ended-run, missing-build and Updating pages name the tab's and the Apple touch icon", () => {
  const pages = [endedPage("work", { state: "ended", run: "A11-1", kind: "ticket", outcome: "finished" }), missingBuildPage(["/v/ui/dist"]), updatingPage(null)];
  for (const page of pages) assert.deepEqual(iconTags(page), SERVICE_LINKS);
});

test("HEY-657: a page with no build is sent with a policy that allows its icon", async () => {
  await using served = await ui([WORK], { uiBuilds: [join(temporaryDirectory("ui-icons-"), "ui-build")], noBuild: "missing" });
  const cookie = await pairedCookie(served.base, served.local.key);
  const answer = await fetch(`${served.base}/`, { headers: { cookie } });
  assert.equal(answer.headers.get("content-security-policy"), SERVICE_PAGE_CSP);
  assert.match(SERVICE_PAGE_CSP, /img-src 'self'/);
});
