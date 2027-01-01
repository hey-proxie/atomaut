/** HEY-375: the facts of a pull request's paperwork, read from its clone. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { paperworkAnswerOf, unreadOf } from "./command-read.ts";
import { readPaperwork } from "./read.ts";
import type { ReadSeams } from "./read.types.ts";

const HEAD = "a".repeat(40);
const URL_ONE = "https://github.com/Owner/repo/pull/7";
const FILE = ".acceptance/admin~hey-1-thing.md";

const NUL = "\u{0}";

const ANSWERS: Readonly<Record<string, string>> = {
  "remote get-url origin": "git@github.com:owner/repo.git\n",
  "merge-base refs/remotes/origin/main": "base\n",
  "diff --name-only --no-renames -z base": `src/a.ts\0${FILE}\0`,
  "diff --name-only --no-renames -z --diff-filter=A": `${FILE}\0`,
  "ls-tree -r -t -z": `040000 tree aa\tsrc${NUL}040000 tree cc\tsrc/deep${NUL}100644 blob dd\tsrc/deep/there.test.ts${NUL}100644 blob bb\tpackage.json\0`,
  "ls-tree -z": `040000 tree aa\tsrc${NUL}100644 blob bb\tpackage.json\0`,
  "ls-tree --name-only -z base": ".acceptance/other.md\0",
  "show": "Acceptance:\n```bash\nnode --test\n```\n",
};

function seams(asked: string[] = []): ReadSeams {
  const state = { head: HEAD, view: { number: 7, body: "Closes HEY-1", headRefName: "admin/hey-1-thing", baseRefName: "main", author: { login: "worker" } } } as unknown as ReviewState;
  return {
    state: async () => state,
    clones: { app: "/clones/app" },
    git: async (_clone, arguments_) => {
      const line = arguments_.join(" ");
      asked.push(line);
      const known = Object.keys(ANSWERS).filter((start) => line.startsWith(start)).toSorted((one, other) => other.length - one.length)[0];
      return known === undefined ? "" : ANSWERS[known];
    },
    titles: () => ({ base: [], head: [], written: new Map() }),
    ticket: async () => null,
  };
}

test("the acceptance file the head adds is read from the head's tree, so a complete pull request has no miss", async () => {
  const asked: string[] = [];
  const answer = await readPaperwork(URL_ONE, seams(asked));
  assert.deepEqual([answer.head, answer.misses], [HEAD, []]);
  assert.ok(asked.includes(`show ${HEAD}:${FILE}`), asked.join("\n"));
  assert.ok(asked.includes("fetch --quiet --no-tags origin +refs/heads/main:refs/remotes/origin/main refs/pull/7/head"), "no ref of its own is left in the clone");
});

test("HEY-393: a Region's files are read by the root folders of the pull request's own tree, those of its base among them", async () => {
  const given = seams();
  const listed: Readonly<Record<string, string>> = { [`ls-tree -r -t -z ${HEAD}`]: "", "ls-tree -z base": "040000 tree aa\tmiddleware\0", [`diff --name-only --no-renames -z base ${HEAD}`]: "middleware/bundle/build.sh\0" };
  const state = { head: HEAD, view: { number: 7, body: "## Region\n\n- `middleware/bundle/build.sh`\n", headRefName: "admin/hey-1-thing", baseRefName: "main", author: { login: "worker" } } } as unknown as ReviewState;
  const answer = await readPaperwork(URL_ONE, { ...given, state: async () => state, git: async (clone, arguments_) => listed[arguments_.join(" ")] ?? given.git(clone, arguments_) });
  assert.deepEqual(answer.misses.filter(({ kind }) => kind === "region"), []);
});

test("HEY-433: the head's files are read from one listing of its tree, so a nested test file is found and an absent one is a miss", async () => {
  const asked: string[] = [];
  const given = seams(asked);
  const command = "Acceptance:\n```bash\nnode --test src/deep/there.test.ts src/deep/gone.test.ts\n```\n";
  const answer = await readPaperwork(URL_ONE, { ...given, git: async (clone, arguments_) => (arguments_[0] === "show" ? command : given.git(clone, arguments_)) });
  assert.deepEqual(answer.misses.map(({ what }) => what), [`${FILE}: the acceptance command names src/deep/gone.test.ts, which is not in the tree at the head`]);
  assert.deepEqual(asked.filter((line) => line.startsWith("ls-tree") && line.endsWith(HEAD)), [`ls-tree -r -t -z ${HEAD}`]);
});

test("a repository with no clone on this host is not read", async () => {
  await assert.rejects(readPaperwork("https://github.com/owner/other/pull/7", seams()), /no clone of owner\/other/);
});

test("a check that crashed says its error, not the version Node ends a crash with", () => {
  const stderr = "node:internal/modules/package_json_reader:331\n\nError [ERR_MODULE_NOT_FOUND]: Cannot find package 'typescript'\n    at Object.getPackageJSONURL\n\nNode.js v24.24.0\n";
  assert.deepEqual(unreadOf({ stderr }), { unread: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'typescript'" });
  assert.deepEqual(unreadOf({ stderr: "file:///tool/project-config.ts:126\n  return new ProjectDeclarationRefusalError({\n\nProjectDeclarationRefusalError: it is unset\n    at run\n\nNode.js v24.24.0" }), { unread: "ProjectDeclarationRefusalError: it is unset" });
  assert.deepEqual(unreadOf({ stderr: "ticket:paperwork: no such pull request\n" }), { unread: "ticket:paperwork: no such pull request" });
});

for (const settled of ["MERGED", "CLOSED"]) {
  test(`HEY-530, HEY-543: a ${settled.toLowerCase()} pull request has no miss and nothing unchecked, and git is asked nothing`, async () => {
    const asked: string[] = [];
    const given = seams(asked);
    const state = { head: HEAD, view: { number: 7, state: settled, body: "" } } as unknown as ReviewState;
    const answer = await readPaperwork(URL_ONE, { ...given, state: async () => state });
    assert.deepEqual([answer, asked], [{ head: HEAD, misses: [], unchecked: [], isSettled: true }, []]);
    assert.deepEqual(paperworkAnswerOf(JSON.stringify(answer)), answer, "the board reads it from the command's output");
  });
}
