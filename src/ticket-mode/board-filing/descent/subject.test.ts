// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is the fake and the board a fake over fixture reads; nothing is sent
/** HEY-324: what parks a finding of a later generation: the same file, or the same symptom, as its parent. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chainBoard, IN_HEAD } from "./chain.test.support.ts";
import { isSameSubject, pathsIn } from "./subject.ts";

const text = (title: string, description = "") => ({ title, description });

test("HEY-324: one path in both texts is the same file, without its line number, and a shorter path matches a longer one only at a folder", () => {
  const parent = text("the parent", "see src/lib/blank-comments.ts");
  assert.equal(isSameSubject(text("a", "at src/lib/blank-comments.ts:139"), parent), true);
  assert.equal(isSameSubject(text("a", "`lib/blank-comments.ts`"), parent), true);
  assert.equal(isSameSubject(text("a", "`b/blank-comments.ts`"), parent), false);
  assert.equal(isSameSubject(text("a", "https://x.dev/src/lib/blank-comments.ts"), parent), false, "a link is no file of the finding's");
  assert.deepEqual(pathsIn("found-on-path.json and e.g. and/or Node.js/Next.js i.e./e.g."), []);
  assert.deepEqual(pathsIn("./.github/workflows/ci.yml"), [".github/workflows/ci.yml"]);
});

test("HEY-324: alike titles are the same symptom", () => {
  assert.equal(isSameSubject(text("scanner is quadratic on nested braces"), text("scanner is quadratic on nested parentheses braces")), true);
  assert.equal(isSameSubject(text("the doctor misses a disk"), text("scanner is quadratic on nested braces")), false);
});

test("HEY-324: a later generation's finding about another file and another symptom is filed to be queued, with its line", async () => {
  const made = chainBoard();
  const [first] = await made.run("HEY-257", [IN_HEAD]);
  const [other] = await made.run(first, [{ title: "the doctor misses a full disk", description: "`src/doctor/disk.ts` says nothing." }]);
  assert.deepEqual([made.descentOf(other)?.parked, made.descentOf(other)?.line], [false, [first, "HEY-257"]]);
});

test("HEY-324: findings filed as one ticket are parked only if every one of them would be", async () => {
  const twin = { title: "scanner is quadratic on nested braces", description: "In `src/lib/blank-comments.ts`." };
  const made = chainBoard();
  const [first, second] = await made.run("HEY-257", [IN_HEAD, { title: "the doctor misses a full disk", description: "`src/doctor/disk.ts`" }]);
  made.write("HEY-257", [twin]);
  const mixed = await made.run(first, [twin]);
  assert.deepEqual([mixed.length, made.descentOf(mixed[0])?.parked, made.descentOf(mixed[0])?.line], [1, false, ["HEY-257"]], made.said.join("\n"));
  const later = { title: "the doctor misses a disk that is nearly full", description: "`src/doctor/disk.ts`" };
  const [alone] = await made.run(second, [later]);
  assert.equal(made.descentOf(alone)?.parked, true);
});
