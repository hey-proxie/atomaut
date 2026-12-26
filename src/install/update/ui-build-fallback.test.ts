// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fetches go to a static server on 127.0.0.1 that this file starts (`fixtures/release-server.ts`); nothing reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { pruneVersions } from "../tool-copy/tool-install.ts";
import { fixUiBuild } from "../doctor/rows/ui-build-row.ts";
import { healBuildOf } from "../../ticket-mode/ui-server.ts";
import { byText } from "../../lib/text/by-text.ts";
import type { DeferredWork } from "./ui-build-fallback.types.ts";
import { tool } from "./ui-build-fallback.test.support.ts";

test("the prune keeps the newest older release that holds a UI build, which the board serves while current has none", () => {
  const directory = tool(["v0.1.0", "v0.2.0", "v0.3.0"], ["v0.1.0", "v0.2.0"], "v0.3.0");
  const removed = pruneVersions({ tool: directory, inUse: [], self: join(directory, "elsewhere") });
  assert.deepEqual(removed, ["v0.1.0"]);
  assert.deepEqual(readdirSync(join(directory, "versions")).toSorted(byText), ["v0.2.0", "v0.3.0"]);
});

test("the fallback is the newest older release WITH a build: an older one that has none is no fallback", () => {
  const directory = tool(["v0.1.0", "v0.2.0", "v0.3.0"], ["v0.1.0"], "v0.3.0");
  assert.deepEqual(pruneVersions({ tool: directory, inUse: [], self: join(directory, "elsewhere") }), ["v0.2.0"]);
  assert.deepEqual(readdirSync(join(directory, "versions")).toSorted(byText), ["v0.1.0", "v0.3.0"]);
});

test("POSITIVE CONTROL: with current holding its own build, an older release is still kept as the fallback only if it is the newest older one with a build", () => {
  const directory = tool(["v0.1.0", "v0.2.0", "v0.3.0"], ["v0.1.0", "v0.2.0", "v0.3.0"], "v0.3.0");
  assert.deepEqual(pruneVersions({ tool: directory, inUse: [], self: join(directory, "elsewhere") }), ["v0.1.0"]);
});

test("doctor --fix: a release whose build is in place says so and fetches nothing; a folder that is not a release has nothing to fetch", () => {
  const directory = tool(["v0.2.0"], ["v0.2.0"], "v0.2.0");
  assert.deepEqual(fixUiBuild(join(directory, "versions", "v0.2.0")), { line: "ui build: the UI build of v0.2.0 is in place", failed: false });
  assert.deepEqual(fixUiBuild(temporaryDirectory("not-a-release-")), { line: "ui build: not a release folder, so there is no build to fetch", failed: false });
});

test("the ui server's heal runs after the request, at most once a minute, and does nothing outside a release folder", () => {
  const directory = tool(["v0.2.0"], [], "v0.2.0");
  let clock = 0;
  const scheduled: DeferredWork[] = [];
  const heal = healBuildOf(join(directory, "versions", "v0.2.0"), { now: () => clock, later: (work) => { scheduled.push(work); }, log: () => undefined });
  heal();
  heal();
  assert.equal(scheduled.length, 1, "a second Updating answer within the minute schedules nothing");
  clock = 60_000;
  heal();
  assert.equal(scheduled.length, 2, "a minute later it tries again");
  const none: DeferredWork[] = [];
  healBuildOf(temporaryDirectory("not-a-release-"), { later: (work) => { none.push(work); } })();
  assert.equal(none.length, 0);
});
