// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads and writes JSON in a temporary folder; nothing reaches `gh`, `herdr` or the network
/**
 * A file added to `test-spawns.baseline.json` is refused against its base, over a repository in memory. The checks of the ban itself, and of the real list against its real base, start ESLint or git and are in
 * `test-spawns-ratchet.e2e.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { branchOffMemoryList } from "./branch-off-memory-list.test.support.ts";
import { BASELINE_FILE, growth } from "./test-spawns-ratchet.test.support.ts";

const listText = (files: readonly string[]): string => JSON.stringify({ files });

test("NEGATIVE CONTROL: a branch that adds a file to the baseline is refused against its base, naming the file, and one that drops a file is not", () => {
  const { dir, write, reads } = branchOffMemoryList({ file: BASELINE_FILE, text: listText(["src/a.test.ts", "src/b.test.ts"]) });
  const judge = () => growth(dir, { environment: {}, reads });
  write(listText(["src/a.test.ts", "src/c.test.ts"]));
  assert.deepEqual(judge(), { grown: ["src/c.test.ts"], judged: "against the base" });
  write(listText(["src/b.test.ts"]));
  assert.deepEqual(judge().grown, [], "CONTROL: a file dropped is a shrink, which passes");
  write(listText([]));
  assert.deepEqual(judge().grown, []);
});
