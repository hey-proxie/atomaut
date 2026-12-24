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
import { SPAWN_LIST_FILE, TEST_SPAWN_LIMIT, withMargin } from "../test-host/test-spawn-limit.ts";
import { grownEntries, renamedSince } from "./moved-entries-fixture.ts";
import { branchOffList, ROOT, textAtBase } from "./shrinking-list-fixture.ts";

type Limits = Record<string, number>;

/** The size of the first list, in files and in programs: the most it may hold wherever no base can be read. Lower both when the list has shrunk a long way. */
const FIRST = { files: 149, programs: 23_968, waits: 5 };

const limitsIn = (text: string): Limits => (JSON.parse(text) as { files: Limits }).files;
const listed = (): Limits => limitsIn(readFileSync(join(ROOT, SPAWN_LIST_FILE), "utf8"));
const listText = (files: Limits): string => JSON.stringify({ files });

test("the list says only what is true: every listed file exists and its number is one the limit would refuse", () => {
  const files = Object.keys(listed());
  assert.deepEqual(files.filter((file) => !existsSync(join(ROOT, file))), [], `these files are gone: take them out of ${SPAWN_LIST_FILE}`);
  assert.deepEqual(files.filter((file) => withMargin(listed()[file]!) <= TEST_SPAWN_LIMIT), [], `these entries allow no more than the limit does: take them out of ${SPAWN_LIST_FILE}`);
  assert.deepEqual(files, files.toSorted(), "the files are sorted, so two pull requests that each drop one merge without a conflict");
});

test("the files that wait by asking again are listed files, and no more of them than the first list had", () => {
  const { files, waits } = JSON.parse(readFileSync(join(ROOT, SPAWN_LIST_FILE), "utf8")) as { files: Limits; waits: string[] };
  assert.deepEqual(waits.filter((file) => files[file] === undefined), [], `these are not in \`files\`: take them out of \`waits\``);
  assert.ok(waits.length <= FIRST.waits, "a test that waits is given a clock or an answer, not more room");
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


/**
 * What the list of `repo` allows that its base did not, a moved file's new path not among them. A base with no list yet, or none to read, leaves only the first size to hold it.
 * @param repo the checkout whose change is judged
 * @param env the environment the base is resolved under
 */
function growth(repo: string, env: NodeJS.ProcessEnv = process.env): { grown: string[]; judged: string } {
  const atBase = textAtBase(repo, SPAWN_LIST_FILE, env);
  if ("unreadable" in atBase) return { grown: [], judged: atBase.unreadable };
  if (atBase.text === null) return { grown: [], judged: "against the base, which has no list yet" };
  const current = limitsIn(readFileSync(join(repo, SPAWN_LIST_FILE), "utf8"));
  return { grown: grownEntries({ earlier: limitsIn(atBase.text), current, repo, renamed: renamedSince(repo, atBase.ref) }), judged: "against the base" };
}
