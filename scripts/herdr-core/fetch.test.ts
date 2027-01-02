import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { fetchPinnedHc } from "./fetch.ts";
import { HC_SHA256, hcTarget } from "./pin.ts";

test("an archive whose sha256 is not the pinned one is refused before anything is written or unpacked", async (context) => {
  const folder = mkdtempSync(path.join(tmpdir(), "hc-fetch-"));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  const unpacked: string[] = [];
  const steps = { download: async () => new TextEncoder().encode("not hc"), unpack: (archive: string) => void unpacked.push(archive) };
  const pinned = HC_SHA256[hcTarget(process.platform, process.arch)];
  await assert.rejects(fetchPinnedHc(folder, steps), new RegExp(`sha256 is [0-9a-f]{64}, not the pinned ${pinned}`));
  assert.deepEqual(unpacked, []);
  assert.deepEqual(readdirSync(folder), []);
});
