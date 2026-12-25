// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host and git are injected fakes; nothing is spawned
/** HEY-375: the facts of a pull request's paperwork, read from its clone. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewState } from "../../plugins/contracts/code-host.ts";
import { unreadOf } from "./command-read.ts";
import { readPaperwork, type ReadSeams } from "./read.ts";

const HEAD = "a".repeat(40);
const URL_ONE = "https://github.com/Owner/repo/pull/7";
const FILE = ".acceptance/admin~hey-1-thing.md";

const ANSWERS: Readonly<Record<string, string>> = {
  "remote get-url origin": "git@github.com:owner/repo.git\n",
  "merge-base refs/remotes/origin/main": "base\n",
  "diff --name-only --no-renames -z base": `src/a.ts\0${FILE}\0`,
  "diff --name-only --no-renames -z --diff-filter=A": `${FILE}\0`,
  "ls-tree --name-only -z": "src\0package.json\0",
  "ls-tree --name-only -z base": ".acceptance/other.md\0",
  "show": "Acceptance:\n```bash\nnode --test\n```\n",
};

function seams(asked: string[] = []): ReadSeams {
  const state = { head: HEAD, view: { number: 7, body: "Closes HEY-1", headRefName: "admin/hey-1-thing", baseRefName: "main", author: { login: "worker" } } } as unknown as ReviewState;
  return {
    state: async () => state,
    clones: { app: "/clones/app" },
    git: async (_clone, args) => {
      const line = args.join(" ");
      asked.push(line);
      const known = Object.keys(ANSWERS).filter((start) => line.startsWith(start)).sort((one, other) => other.length - one.length)[0];
      return known === undefined ? "" : ANSWERS[known];
    },
    titles: () => ({ base: [], head: [] }),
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

test("a repository with no clone on this host is not read", async () => {
  await assert.rejects(readPaperwork("https://github.com/owner/other/pull/7", seams()), /no clone of owner\/other/);
});

test("a check that crashed says its error, not the version Node ends a crash with", () => {
  const stderr = "node:internal/modules/package_json_reader:331\n\nError [ERR_MODULE_NOT_FOUND]: Cannot find package 'typescript'\n    at Object.getPackageJSONURL\n\nNode.js v24.24.0\n";
  assert.deepEqual(unreadOf({ stderr }), { unread: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'typescript'" });
  assert.deepEqual(unreadOf({ stderr: "file:///tool/project-config.ts:126\n  return new ProjectDeclarationRefusal({\n\nProjectDeclarationRefusal: it is unset\n    at run\n\nNode.js v24.24.0" }), { unread: "ProjectDeclarationRefusal: it is unset" });
  assert.deepEqual(unreadOf({ stderr: "ticket:paperwork: no such pull request\n" }), { unread: "ticket:paperwork: no such pull request" });
});
