/**
 * No run is given a path under `tool/versions/` that an update may remove (HEY-597): every file, start argument and pane variable of each kind of run is read.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { ticketDirectory, ticketFolder } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { toolRootsInUse } from "../queue/queue-pins.ts";
import { approve } from "../queue/queue-transitions.ts";
import { briefOf, DRAFT, endRun, installedTool, keepSession } from "./run-tool-path.test.support.ts";
import type { Made } from "./run-tool-path.types.ts";

const VERSIONED = /[^\s"'`]*\/tool\/versions\/[^/\s"'`]+/g;

const filesUnder = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true, recursive: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));

/** Fails when anything the run `key` of `made` was given names a version folder that an update may remove, saying which `kind` of run it was. */
function assertNoRemovablePath(made: Made, key: string, kind: string): void {
  const held = toolRootsInUse(made.store.get());
  const files = [...filesUnder(ticketDirectory(made.settings, key)), ...filesUnder(ticketFolder(made.settings, key))];
  assert.ok(files.some((file) => file.endsWith("settings.local.json")), `POSITIVE CONTROL: ${kind} has a settings file`);
  for (const file of files) assertFileNamesNoRemovablePath(file, held, kind);
  const environments = made.herdr.envs.values().toArray();
  const given = JSON.stringify([made.herdr.calls, environments]);
  assert.deepEqual(given.match(VERSIONED) ?? [], [], `${kind}: the start prompt, flags and pane environment`);
}

/** Fails when `file`, given to a run of `kind`, names a version folder outside `held`: only a settings file may, since Claude Code reads its hooks while the run lives. */
function assertFileNamesNoRemovablePath(file: string, held: readonly string[], kind: string): void {
  const named = readFileSync(file, "utf8").match(VERSIONED) ?? [];
  const allowed = file.endsWith("settings.local.json") ? held : [];
  assert.deepEqual(named.filter((path) => !allowed.includes(path)), [], `${kind}: ${file}`);
}

test("HEY-597: a run is given no removable version path", async () => {
  const { hookNow } = installedTool();
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], planFirst: ["NBF-2"], tickets: { localReview: true }, hook: hookNow() });
  await made.pool.tick();
  assertNoRemovablePath(made, "NBF-1", "a work run");
  assertNoRemovablePath(made, "NBF-2", "a planning run");

  keepSession(made, "NBF-1");
  await endRun(made, "NBF-1", DRAFT);
  made.store.set(approve(made.store.get(), "NBF-1", 200));
  await made.pool.tick();
  assert.match(briefOf(made, "NBF-1"), /pr:open edit/, "POSITIVE CONTROL: the feedback brief is written");
  assertNoRemovablePath(made, "NBF-1", "a feedback round");

  await endRun(made, "NBF-1", { kind: "reviewed", prs: DRAFT.prs });
  made.pool.talk("NBF-1");
  await made.pool.tick();
  assert.equal(made.entry("NBF-1").phase, "running", "POSITIVE CONTROL: the talk session started");
  assertNoRemovablePath(made, "NBF-1", "a talk session");
});
