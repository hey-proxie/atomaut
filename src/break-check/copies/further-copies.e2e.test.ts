/** HEY-533: the copies of further jobs, made of a real checkout */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Plan } from "../index/command.types.ts";
import { bareRepository } from "../own-forms.e2e.test.support.ts";
import { makeCopy, treeOfCopy } from "./copies.ts";
import { FurtherCopies } from "./further-copies.ts";

/** A maker of further copies of a new checkout, whose first copy's tree is taken: its parts, and what it said. */
async function furtherCopies() {
  const root = bareRepository({ "a.txt": "one\n" });
  const directory = temporaryDirectory("break-check-further-");
  const linked = { packages: [], paths: [] };
  const plan = { root, linked, leftOut: null, folder: "" } as unknown as Plan;
  await makeCopy(root, join(directory, "copy-0"), plan);
  const said: string[] = [];
  const copies: string[] = [join(directory, "copy-0")];
  const isolations: Array<readonly string[]> = [[]];
  const wanted = { isWanted: true, refusals: 0 };
  const further = new FurtherCopies({
    plan, directory, tree: await treeOfCopy(copies[0]), copies, isolations, isolationOf: async (job) => [`job-${job}`], say: (words) => void said.push(words),
    isWanted: () => wanted.isWanted, onRefused: () => void (wanted.refusals += 1),
  });
  return { root, directory, further, copies, isolations, said, wanted };
}

test("HEY-533: a further copy is made once, with its isolation, and used again", async () => {
  const { directory, further, copies, isolations } = await furtherCopies();
  assert.deepEqual(await Promise.all([further.prepare(1), further.prepare(2)]), [true, true]);
  assert.deepEqual([copies[1], isolations[2]], [join(directory, "copy-1"), ["job-2"]]);
  writeFileSync(join(directory, "copy-1", "a.txt"), "kept\n");
  assert.equal(await further.prepare(1), true);
  assert.equal(readFileSync(join(directory, "copy-1", "a.txt"), "utf8"), "kept\n");
});

test("HEY-533: a checkout changed after the start gets no further copy, and says so once", async () => {
  const { root, directory, further, copies, said, wanted } = await furtherCopies();
  writeFileSync(join(root, "a.txt"), "two\n");
  assert.deepEqual(await Promise.all([further.prepare(1), further.prepare(2)]), [false, false]);
  assert.equal(await further.prepare(3), false);
  assert.deepEqual([copies.length, existsSync(join(directory, "copy-1"))], [1, false]);
  assert.deepEqual([said, wanted.refusals], [["break-check: the checkout changed since the check started, so no further copy is made"], 1]);
});

test("HEY-533: no copy is made once none is wanted", async () => {
  const { directory, further, wanted } = await furtherCopies();
  wanted.isWanted = false;
  assert.equal(await further.prepare(1), false);
  assert.equal(existsSync(join(directory, "copy-1")), false);
});
