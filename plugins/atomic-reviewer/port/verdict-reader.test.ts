/** HEY-535: the reader's memory is by checkout, and its looks at one checkout take turns. */
import assert from "node:assert/strict";
import { statSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { verdictReader } from "./verdict-reader.ts";

test("a short file says its first line alone, and forgetting one checkout keeps what another's files said", async () => {
  const root = temporaryDirectory("verdict-reader-");
  const paths = ["one", "one-more"].map((name) => join(root, `${name}.md`));
  for (const path of paths) writeFileSync(path, "abc");
  const opened: string[] = [];
  const reader = verdictReader((path) => { opened.push(path); return open(path, "r"); });
  const sayAll = () => Promise.all(paths.map((path) => reader.saidBy(path, statSync(path))));
  assert.deepEqual(await sayAll(), [{ line: "abc" }, { line: "abc" }]);
  reader.forget(join(root, "one"));
  await sayAll();
  assert.equal(opened.length, 2, "neither file is under that folder");
  reader.forget(root);
  await sayAll();
  assert.equal(opened.length, 4);
});

test("a look at a checkout begins after the one before it has ended, though that one failed", async () => {
  const reader = verdictReader();
  const held: PromiseWithResolvers<void> = Promise.withResolvers();
  const seen: string[] = [];
  const first = reader.inTurn("tree", async () => {
    await held.promise;
    seen.push("first");
    throw new Error("unreadable");
  });
  const second = reader.inTurn("tree", async () => { seen.push("second"); });
  await reader.inTurn("another", async () => { seen.push("another"); });
  held.resolve();
  await assert.rejects(first);
  await second;
  assert.deepEqual(seen, ["another", "first", "second"]);
});
