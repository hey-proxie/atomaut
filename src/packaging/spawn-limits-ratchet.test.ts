// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads JSON off disk and runs `git` in a sandbox repository; nothing reaches `gh`, `herdr` or the network
/**
 * `spawn-limits.baseline.json`, the test files that may start more than `TEST_SPAWN_LIMIT` programs, only shrinks. Whether a file is within its number is judged where it is counted, in the run
 * (`test-spawn-limit.ts`); what is held here is the list itself.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { withGitSandbox } from "../lib/git-sandbox.ts";
import { SPAWN_LIST_FILE, TEST_SPAWN_LIMIT, withMargin } from "../test-spawn-limit.ts";
import { branchOffList, ROOT, textAtBase } from "./shrinking-list-fixture.ts";

type Limits = Record<string, number>;

/** The size of the first list, in files and in programs: the most it may hold wherever no base can be read. Lower both when the list has shrunk a long way. */
const FIRST = { files: 158, programs: 26_399 };

const limitsIn = (text: string): Limits => (JSON.parse(text) as { files: Limits }).files;
const listed = (): Limits => limitsIn(readFileSync(join(ROOT, SPAWN_LIST_FILE), "utf8"));
const listText = (files: Limits): string => JSON.stringify({ files });

/** The entries of `current` that `earlier` did not allow: a new file, or a higher number. */
const raised = (current: Limits, earlier: Limits): string[] => Object.keys(current).filter((file) => !(current[file]! <= (earlier[file] ?? 0)));

/**
 * What the list of `repo` allows that its base did not, and what it was judged against. A base with no list yet, or none to read, leaves only the first size to hold it.
 * @param repo the checkout whose change is judged
 * @param env the environment the base is resolved under
 */
function growth(repo: string, env: NodeJS.ProcessEnv = process.env): { grown: string[]; judged: string } {
  const atBase = textAtBase(repo, SPAWN_LIST_FILE, env);
  if ("unreadable" in atBase) return { grown: [], judged: atBase.unreadable };
  if (atBase.text === null) return { grown: [], judged: "against the base, which has no list yet" };
  return { grown: raised(limitsIn(readFileSync(join(repo, SPAWN_LIST_FILE), "utf8")), limitsIn(atBase.text)), judged: "against the base" };
}

test("the list says only what is true: every listed file exists and its number is one the limit would refuse", () => {
  const files = Object.keys(listed());
  assert.deepEqual(files.filter((file) => !existsSync(join(ROOT, file))), [], `these files are gone: take them out of ${SPAWN_LIST_FILE}`);
  assert.deepEqual(files.filter((file) => withMargin(listed()[file]!) <= TEST_SPAWN_LIMIT), [], `these entries allow no more than the limit does: take them out of ${SPAWN_LIST_FILE}`);
  assert.deepEqual(files, files.toSorted(), "the files are sorted, so two pull requests that each drop one merge without a conflict");
});

test("ACCEPTANCE: the list only shrinks: no file is added or raised against its base, and it is never larger than the first one", (context) => {
  const { grown, judged } = growth(ROOT);
  context.diagnostic(`${SPAWN_LIST_FILE} judged ${judged}`);
  assert.deepEqual(grown, [], `${SPAWN_LIST_FILE} grew: start fewer programs instead of raising a number`);
  assert.ok(Object.keys(listed()).length <= FIRST.files, "more files than the first list");
  assert.ok(Object.values(listed()).reduce((sum, programs) => sum + programs, 0) <= FIRST.programs, "more programs than the first list allowed");
  if (process.env.GITHUB_ACTIONS === "true") assert.match(judged, /^against the base/);
});

test("NEGATIVE CONTROL: a branch that adds a file or raises a number is refused against its base, and one that lowers or drops one is not", () => {
  withGitSandbox((box) => {
    const write = branchOffList(box, { file: SPAWN_LIST_FILE, text: listText({ "src/a.test.ts": 100, "src/b.test.ts": 100 }) });
    write(listText({ "src/a.test.ts": 101, "src/b.test.ts": 100, "src/c.test.ts": 60 }));
    assert.deepEqual(growth(box.dir, {}), { grown: ["src/a.test.ts", "src/c.test.ts"], judged: "against the base" });
    write(listText({ "src/a.test.ts": 70 }));
    assert.deepEqual(growth(box.dir, {}).grown, [], "CONTROL: a lower number and a dropped file are a shrink");
  });
});
