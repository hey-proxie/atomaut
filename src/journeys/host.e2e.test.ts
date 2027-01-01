/** What the journeys command reads of a real git checkout. */
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { journeyHost } from "./host.ts";

function repository(): string {
  const root = temporaryDirectory("journeys-host-");
  fixtureGit(root, "init", "--quiet");
  writeFileSync(join(root, "kept"), "one\n");
  writeFileSync(join(root, "other"), "one\n");
  fixtureGit(root, "add", "-A");
  fixtureGit(root, "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "first");
  return root;
}

test("the checkout's revision and changes are read, a change or a new file under a path is told, and an unknown revision counts as changed", () => {
  const root = repository();
  const host = journeyHost(root);
  const { revision, dirty } = host.head();
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.equal(dirty, false);
  assert.equal(host.changedSince(revision, ["kept", "other"]), false);
  appendFileSync(join(root, "kept"), "two\n");
  assert.equal(host.head().dirty, true);
  assert.deepEqual([host.changedSince(revision, ["kept"]), host.changedSince(revision, ["other"])], [true, false]);
  writeFileSync(join(root, "new"), "one\n");
  assert.equal(host.changedSince(revision, ["new"]), true);
  assert.equal(host.changedSince("0000000000000000000000000000000000000000", ["other"]), true);
});

test("a file that is not there reads as null, one that cannot be read throws, and a written file is there with its folder", () => {
  const root = temporaryDirectory("journeys-files-");
  const host = journeyHost(root);
  assert.equal(host.read(join(root, "out", "results.json")), null);
  const nested = join(root, "out", "deeper", "results.json");
  host.write(nested, "{}");
  assert.equal(host.read(nested), "{}");
  assert.throws(() => host.read(root), { code: "EISDIR" });
});
