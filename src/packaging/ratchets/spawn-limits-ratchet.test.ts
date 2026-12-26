// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads JSON off disk and writes it in a temporary folder; nothing reaches `gh`, `herdr` or the network
/**
 * `spawn-limits.baseline.json`, the test files that may start more programs than their kind allows (`files` over `TEST_SPAWN_LIMIT`, `light` unit test files up to it), only shrinks. Whether a file is within its number is judged where it is counted, in the run
 * (`test-spawn-limit.ts`); what is held here is the list itself. The real list against its real base starts git and is in `spawn-limits-ratchet.e2e.test.ts`.
 */
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { isEndToEnd, SPAWN_LIST_FILE, TEST_SPAWN_LIMIT, withMargin } from "../../test-host/test-spawn-limit.ts";
import type { SpawnList } from "../../test-host/test-spawn-limit.ts";
import { branchOffMemoryList } from "./branch-off-memory-list.test.support.ts";
import { ROOT } from "./shrinking-list-fixture.ts";
import { FIRST, growth, grownSince, listedIn } from "./spawn-limits-ratchet.test.support.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { FileCheck, Limits, WaitingList } from "./spawn-limits-ratchet.types.ts";
import assert from "node:assert/strict";

/** The same for both keys together, as they were when `light` came in: a heavy file that gets lighter moves its entry from `files` to `light`, so only their sum is held. */
const FIRST_BOTH = { files: 709, programs: 24_621 };

const committed = (): SpawnList => JSON.parse(readFileSync(join(ROOT, SPAWN_LIST_FILE), "utf8")) as SpawnList;
const listed = (): Limits => listedIn(ROOT);
const listText = (files: Limits): string => JSON.stringify({ files });

test("the list says only what is true: every listed file exists and its number is one the limit would refuse", () => {
  const files = Object.keys(listed());
  assert.deepEqual(files.filter((file) => !existsSync(join(ROOT, file))), [], `these files are gone: take them out of ${SPAWN_LIST_FILE}`);
  assert.deepEqual(files.filter((file) => withMargin(listed()[file]!) <= TEST_SPAWN_LIMIT), [], `these entries allow no more than the limit does: take them out of ${SPAWN_LIST_FILE}`);
  assert.deepEqual(files, files.toSorted(compareCodeUnits), "the files are sorted, so two pull requests that each drop one merge without a conflict");
});

test("the files that wait by asking again are listed files, and no more of them than the first list had", () => {
  const { files, waits } = JSON.parse(readFileSync(join(ROOT, SPAWN_LIST_FILE), "utf8")) as WaitingList;
  assert.deepEqual(waits.filter((file) => files[file] === undefined), [], `these are not in \`files\`: take them out of \`waits\``);
  assert.ok(waits.length <= FIRST.waits, "a test that waits is given a clock or an answer, not more room");
});

test("`light` says only what is true: each entry is a unit test file that exists, in no other key, with a number from 1 to the limit, in order", () => {
  const list = committed();
  assert.deepEqual(untrueLight(list, (file) => existsSync(join(ROOT, file))), [], `take these out of \`light\` in ${SPAWN_LIST_FILE}`);
  const light = Object.keys(list.light!);
  assert.deepEqual(light, light.toSorted(compareCodeUnits), "sorted, as `files` is");
});

test("NEGATIVE CONTROL: a `light` entry that is gone, end to end, also heavy, over the limit or zero is named, and a good one is not", () => {
  const light = { "src/a.test.ts": 1, "src/b.e2e.test.ts": 1, "src/c.test.ts": 1, "src/d.test.ts": TEST_SPAWN_LIMIT + 1, "src/e.test.ts": 0, "src/gone.test.ts": 1, "src/f.test.ts": TEST_SPAWN_LIMIT };
  const named = untrueLight({ files: { "src/c.test.ts": 100 }, light }, (file) => file !== "src/gone.test.ts");
  assert.deepEqual(named, ["src/b.e2e.test.ts", "src/c.test.ts", "src/d.test.ts", "src/e.test.ts", "src/gone.test.ts"]);
});

test("ACCEPTANCE: both keys together are never larger than they were when `light` came in", () => {
  const numbers = Object.values({ ...committed().files, ...committed().light });
  assert.ok(numbers.length <= FIRST_BOTH.files, "more files than the first list");
  assert.ok(numbers.reduce((sum, programs) => sum + programs, 0) <= FIRST_BOTH.programs, "more programs than the first list allowed");
});

/** What a change from `base` to `current` may not list, in an empty checkout where git named no rename. */
const grownFrom = (base: SpawnList, current: SpawnList): string[] => grownSince({ base, current, repo: temporaryDirectory("spawn-light-") });

test("NEGATIVE CONTROL: an entry added to `light`, or raised in it, is refused against a base that has the key", () => {
  const base = { files: {}, light: { "src/a.test.ts": 3 } };
  assert.deepEqual(grownFrom(base, { files: {}, light: { "src/a.test.ts": 3, "src/b.test.ts": 1 } }), ["src/b.test.ts"]);
  assert.deepEqual(grownFrom(base, { files: {}, light: { "src/a.test.ts": 4 } }), ["src/a.test.ts"]);
  assert.deepEqual(grownFrom(base, { files: { "src/a.test.ts": 60 }, light: {} }), ["src/a.test.ts"], "a higher number under the other key is a raise too");
  assert.deepEqual(grownFrom(base, { files: {}, light: { "src/a.test.ts": 2 } }), [], "CONTROL: a lower number is a shrink");
});

test("the first appearance of `light` is not growth, while `files` is still held, and a heavy entry may move to `light` with a smaller number", () => {
  const before = { files: { "src/a.test.ts": 100 } };
  assert.deepEqual(grownFrom(before, { files: { "src/a.test.ts": 100 }, light: { "src/b.test.ts": 3 } }), []);
  assert.deepEqual(grownFrom(before, { files: { "src/a.test.ts": 101 }, light: { "src/b.test.ts": 3 } }), ["src/a.test.ts"]);
  assert.deepEqual(grownFrom({ ...before, light: {} }, { files: {}, light: { "src/a.test.ts": 40 } }), []);
});

test("a moved file takes its `light` entry along", () => {
  const change = { base: { files: {}, light: { "src/a.test.ts": 3 } }, current: { files: {}, light: { "src/sub/b.test.ts": 3 } }, repo: temporaryDirectory("spawn-light-") };
  assert.deepEqual(grownSince({ ...change, renamed: new Map([["src/sub/b.test.ts", "src/a.test.ts"]]) }), []);
  assert.deepEqual(grownSince(change), ["src/sub/b.test.ts"]);
});

test("NEGATIVE CONTROL: a branch that adds a file or raises a number is refused against its base, and one that lowers or drops one is not", () => {
  const { dir, write, reads } = branchOffMemoryList({ file: SPAWN_LIST_FILE, text: listText({ "src/a.test.ts": 100, "src/b.test.ts": 100 }) });
  const judge = () => growth(dir, { environment: {}, reads });
  write(listText({ "src/a.test.ts": 101, "src/b.test.ts": 100, "src/c.test.ts": 60 }));
  assert.deepEqual(judge(), { grown: ["src/a.test.ts", "src/c.test.ts"], judged: "against the base" });
  write(listText({ "src/a.test.ts": 70 }));
  assert.deepEqual(judge().grown, [], "CONTROL: a lower number and a dropped file are a shrink");
});


/**
 * The entries of `light` in `list` that may not be there.
 * @param list the committed list
 * @param isPresent whether a file of the list is in the tree
 */
function untrueLight(list: SpawnList, isPresent: FileCheck): string[] {
  const isGood = (file: string, programs: number): boolean => isPresent(file) && !isEndToEnd(file) && list.files[file] === undefined && programs >= 1 && programs <= TEST_SPAWN_LIMIT;
  return Object.entries(list.light ?? {}).filter(([file, programs]) => !isGood(file, programs)).map(([file]) => file);
}
