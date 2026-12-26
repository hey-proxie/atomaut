// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads the disk and runs `git` in a sandbox repository; nothing reaches `gh`, `herdr` or the network
/**
 * A moved file takes its entry of a shrink-only list to its new path (`moved-entries-fixture.ts`): under git's rename with the same or a smaller number, else under the same basename with the same
 * number once the old file is gone. Any other new path is refused. The lists of paths alone (`test-spawns.baseline.json`, `blocking-calls.baseline.json`) and the numbered one share the rule.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withGitSandbox } from "../../lib/git/git-sandbox.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { entriesOf, grownEntries, renamedSince } from "./moved-entries-fixture.ts";
import type { Entries } from "./moved-entries-fixture.types.ts";

const OLD = "src/a.test.ts";
const NEW = "src/sub/renamed.test.ts";
const SAME_NAME = "src/sub/a.test.ts";

/** What a change from `OLD` at 100 to `current` may not list, in the checkout at `repository` (empty unless a test fills it), where git named `renamed`. */
const grown = (current: Entries, renamed?: ReadonlyMap<string, string>, repository = temporaryDirectory("moved-entries-")): string[] =>
  grownEntries({ earlier: { [OLD]: 100 }, current, repo: repository, renamed });

const gitNamed = new Map([[NEW, OLD]]);

test("ACCEPTANCE: a file git saw renamed takes its number, or a smaller one, to the new path, and never a larger one", () => {
  assert.deepEqual(grown({ [NEW]: 100 }, gitNamed), []);
  assert.deepEqual(grown({ [NEW]: 90 }, gitNamed), []);
  assert.deepEqual(grown({ [NEW]: 101 }, gitNamed), [NEW]);
});

test("ACCEPTANCE: where git names no rename, the same basename with the very number takes the entry once the old file is gone", () => {
  assert.deepEqual(grown({ [SAME_NAME]: 100 }), []);
  assert.deepEqual(grown({ [SAME_NAME]: 99 }), [SAME_NAME], "a different number");
  assert.deepEqual(grown({ [NEW]: 100 }), [NEW], "a different basename");
});

test("NEGATIVE CONTROL: the old file still there, or still listed, gives no other path its entry, and one entry answers for one path", () => {
  const repository = temporaryDirectory("moved-entries-");
  mkdirSync(join(repository, "src"));
  writeFileSync(join(repository, OLD), "");
  assert.deepEqual(grown({ [SAME_NAME]: 100 }, undefined, repository), [SAME_NAME]);
  assert.deepEqual(grown({ [OLD]: 100, [NEW]: 100 }, gitNamed), [NEW]);
  assert.deepEqual(grown({ [SAME_NAME]: 100, "src/other/a.test.ts": 100 }), ["src/other/a.test.ts"]);
});

test("the same rule holds a list of paths alone: a moved file keeps its place, and a new one is refused", () => {
  const change = { earlier: entriesOf([OLD]), repo: temporaryDirectory("moved-entries-") };
  assert.deepEqual(grownEntries({ ...change, current: entriesOf([NEW]), renamed: gitNamed }), []);
  assert.deepEqual(grownEntries({ ...change, current: entriesOf([SAME_NAME]) }), []);
  assert.deepEqual(grownEntries({ ...change, current: entriesOf([NEW]) }), [NEW]);
});

test("git's rename of a file since a commit is named as new path to old path", () => {
  withGitSandbox((box) => {
    mkdirSync(join(box.dir, "src", "sub"), { recursive: true });
    writeFileSync(join(box.dir, OLD), "// enough text of its own for git to know the file again\n".repeat(3));
    box.run(["add", "-A"]);
    box.commit("before the move");
    box.run(["mv", OLD, NEW]);
    assert.deepEqual([...renamedSince(box.dir, "HEAD")], [[NEW, OLD]]);
  });
});
