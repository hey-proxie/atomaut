// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the downloads go to a static server on 127.0.0.1 that this file starts (`fixtures/release-server.ts`); nothing reaches GitHub
/**
 * END TO END: a release's UI build fetched with the real `curl` and `tar` from the release's own packing. The decisions are in `ui-asset.test.ts`, which starts no program.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { bsdtarLikeExec, publishUiAsset, startReleaseServer } from "../fixtures/release-server.ts";
import { byText } from "../../lib/text/by-text.ts";
import { ensureUiBuild, uiBuildAttached } from "./ui-asset.ts";
import type { UiSource } from "./ui-asset.types.ts";

/** A server with nothing published, and a version folder that declares a UI build. */
async function setUp() {
  const root = temporaryDirectory("ui-asset-e2e-");
  const server = await startReleaseServer(join(root, "releases"));
  const folder = join(root, "versions", "v0.5.0");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "package.json"), `{"atomaut":{"shipsUiBuild":true}}\n`);
  return { root, server, folder, source: { releases: () => server.url, exec: execFileSync } satisfies UiSource };
}

test("end to end: a build is not yet attached, then packed, attached, downloaded, verified and unpacked by GNU tar through bsdtar's options", async () => {
  const { root, server, folder, source } = await setUp();
  assert.equal(uiBuildAttached(source, "v0.5.0"), "not-yet");
  const distribution = join(root, "dist");
  mkdirSync(distribution);
  writeFileSync(join(distribution, "index.html"), "<title>five</title>\n");
  publishUiAsset(server.root, "v0.5.0", distribution);
  assert.equal(uiBuildAttached(source, "v0.5.0"), "attached");
  const step = ensureUiBuild({ folder, name: "v0.5.0", source: { ...source, exec: bsdtarLikeExec() } });
  assert.deepEqual(step, { state: "ok", said: "✓ UI build for v0.5.0 installed (1 files)" });
  assert.equal(readFileSync(join(folder, "ui-build", "index.html"), "utf8"), "<title>five</title>\n");
  assert.deepEqual(readdirSync(folder).toSorted(byText), ["package.json", "ui-build"]);
});

test("end to end: with no server, the failure carries curl's own words", async () => {
  const { folder } = await setUp();
  const step = ensureUiBuild({ folder, name: "v0.5.0", source: { releases: () => "http://127.0.0.1:1/dl", exec: execFileSync } });
  assert.match(step.state === "failed" ? step.reason : "", /could not be downloaded \(curl: \(7\).*[Cc]onnect/);
});
