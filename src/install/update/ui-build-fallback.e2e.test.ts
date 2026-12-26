// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fetches go to a static server on 127.0.0.1 that this file starts (`fixtures/release-server.ts`); nothing reaches GitHub
/**
 * A missing UI build is fetched with the real `curl` and `tar` from a local release server.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { fixUiBuild } from "../doctor/rows/ui-build-row.ts";
import { healBuildOf } from "../../ticket-mode/ui-server.ts";
import { publishUiAsset, startReleaseServer } from "../fixtures/release-server.ts";
import type { DeferredWork, MissingBuildBody, ReleaseSource, SourceMaker } from "./ui-build-fallback.types.ts";
import { tool } from "./ui-build-fallback.test.support.ts";

/** A built UI as `astro build` leaves it, published as v0.2.0's release asset on a local server: the stand-in for GitHub. */
async function released(): Promise<ReleaseSource> {
  const root = temporaryDirectory("ui-fallback-releases-");
  const server = await startReleaseServer(join(root, "releases"));
  const distribution = join(root, "dist");
  mkdirSync(distribution);
  writeFileSync(join(distribution, "index.html"), "<title>v0.2.0 fetched</title>\n");
  publishUiAsset(server.root, "v0.2.0", distribution);
  return { ui: { releases: () => server.url, exec: execFileSync }, stop: server.stop };
}

/** A source that has no release at all: every download is refused. */
const nothingReleased = async (): Promise<ReleaseSource> => {
  const server = await startReleaseServer(join(temporaryDirectory("ui-fallback-empty-"), "releases"));
  return { ui: { releases: () => server.url, exec: execFileSync }, stop: server.stop };
};

/** v0.2.0 installed as current with its declared UI build missing, and a release source made by `source`: the test runs `body` against them and stops the server whatever happens. */
async function withMissingBuild(source: SourceMaker, body: MissingBuildBody): Promise<void> {
  const folder = join(tool(["v0.2.0"], [], "v0.2.0"), "versions", "v0.2.0");
  const { ui, stop } = await source();
  try {
    body(folder, ui);
  } finally {
    stop();
  }
}

const fetchedPage = (folder: string): string => readFileSync(join(folder, "ui-build", "index.html"), "utf8");

test("doctor --fix FETCHES a release's missing UI build: the build is in place afterwards, and the line says the fetch, not a failure", () => withMissingBuild(() => released(), (folder, ui) => {
  const fixed = fixUiBuild(folder, ui);
  assert.equal(fixed.failed, false, fixed.line);
  assert.match(fixed.line, /^ui build: /);
  assert.doesNotMatch(fixed.line, /in place$/, "a fetch is said as a fetch");
  assert.equal(fetchedPage(folder), "<title>v0.2.0 fetched</title>\n");
  assert.deepEqual(fixUiBuild(folder, ui), { line: "ui build: the UI build of v0.2.0 is in place", failed: false }, "a second run finds it");
}));

test("doctor --fix: a missing build that cannot be fetched FAILS, says why, and leaves no half build", () => withMissingBuild(nothingReleased, (folder, ui) => {
  const fixed = fixUiBuild(folder, ui);
  assert.equal(fixed.failed, true);
  assert.match(fixed.line, /^ui build: the UI build of v0\.2\.0 could not be fetched: /);
  assert.equal(existsSync(join(folder, "ui-build")), false);
}));

test("the ui server's heal, when it runs, FETCHES the missing build and logs what it did", () => withMissingBuild(() => released(), (folder, ui) => {
  const scheduled: DeferredWork[] = [];
  const lines: string[] = [];
  healBuildOf(folder, { later: (work) => { scheduled.push(work); }, log: (line) => { lines.push(line); }, ui })();
  assert.equal(existsSync(join(folder, "ui-build")), false, "nothing is fetched inside the request");
  for (const work of scheduled) work();
  assert.equal(fetchedPage(folder), "<title>v0.2.0 fetched</title>\n");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^ticket:ui: /);
  assert.doesNotMatch(lines[0], /could not|not fetched/);
}));
