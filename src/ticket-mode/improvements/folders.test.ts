/** HEY-642: the proposal folders are kept 180 days, and a killed attempt's work folder goes with the next command. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { improvementsDirectory, KEPT_MS, makeFolder, modifiedAt, tidyFolders, WORK_DIR } from "./folders.ts";
import { appendLedger, ledgerPath } from "./ledger.ts";
import { heldElsewhere } from "./propose.test.support.ts";

const NOW = Date.parse("2027-01-01T00:00:00Z");

function aged(stateDirectory: string, ageMs: number): string {
  const folder = makeFolder(stateDirectory, "old");
  const when = new Date(NOW - ageMs);
  utimesSync(folder, when, when);
  return folder;
}

test("a folder older than 180 days is removed and the ledger stays; a younger one keeps all but its work folder", () => {
  const stateDirectory = temporaryDirectory("improve-folders-");
  appendLedger(stateDirectory, { v: 1, kind: "start", id: "old", at: 0, fingerprint: "f", patchHash: "p", base: "b", mode: "live" });
  const young = makeFolder(stateDirectory, "young");
  mkdirSync(join(young, WORK_DIR, "repo"), { recursive: true });
  writeFileSync(join(young, "proposal.md"), "kept");
  utimesSync(young, new Date(NOW - KEPT_MS), new Date(NOW - KEPT_MS));
  const old = aged(stateDirectory, KEPT_MS + 1);
  tidyFolders(stateDirectory, NOW);
  assert.deepEqual([existsSync(old), existsSync(join(young, "proposal.md")), existsSync(join(young, WORK_DIR)), existsSync(ledgerPath(stateDirectory))], [false, true, false, true]);
});

test("nothing is removed while an attempt is under way, and nothing is written when nothing is over", () => {
  const stateDirectory = temporaryDirectory("improve-folders-");
  tidyFolders(stateDirectory, NOW);
  assert.ok(!existsSync(improvementsDirectory(stateDirectory)));
  const old = aged(stateDirectory, KEPT_MS + 1);
  const release = heldElsewhere(stateDirectory);
  tidyFolders(stateDirectory, NOW);
  assert.ok(existsSync(old));
  release();
  tidyFolders(stateDirectory, NOW);
  assert.ok(!existsSync(old));
});

test("a folder removed since it was listed counts as just changed, and is no error", () => {
  const gone = join(temporaryDirectory("improve-folders-"), "gone");
  assert.equal(modifiedAt(gone, NOW), NOW);
});
