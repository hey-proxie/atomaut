// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `git` and the planner over repositories this file makes in temporary directories; nothing reaches `gh`
/**
 * THE PLAN IS MADE IN A PROCESS OF ITS OWN (HEY-389): the command's half of `check-changed-reuse.test.ts`, over a real repository.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { main, planInChild } from "../../../scripts/check-changed-program.ts";
import { mergeBaseOf, planWithReuse, readTree } from "../../../scripts/check-plan-program.ts";
import { hashFiles, RECORD_FORMAT, writeRecord } from "../../../scripts/test-reuse.ts";
import type { NodeFlagCheck } from "./check-changed-plan.e2e.types.ts";

const TREE: Record<string, string> = {
  ".gitignore": "node_modules/\n",
  "src/asset.json": "{}\n",
  "src/names.test.ts": 'const asset = new URL("./asset.json", import.meta.url);\nasset;\n',
};
const SUITE = ["src/names.test.ts"];

const write = (root: string, path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};

const built = copiedRepository("check-changed-plan-", (root) => {
  for (const [path, text] of Object.entries(TREE)) write(root, path, text);
  fixtureGit(root, "init", "--quiet", "--initial-branch=main");
  fixtureGit(root, "add", "-A");
  fixtureGit(root, "commit", "--quiet", "-m", "base");
  fixtureGit(root, "checkout", "--quiet", "-b", "feature");
  return { root };
});

testEach("the plan a child process makes is the one made in this process (HEY-389)", [
  { name: "a first run", record: false, fresh: false },
  { name: "a run with a record to reuse", record: true, fresh: false },
  { name: "a run with a record and --fresh", record: true, fresh: true },
], ({ record, fresh }) => {
  const { root } = built();
  write(root, "src/asset.json", '{"a":1}\n');
  if (record) writeRecord(root, { format: RECORD_FORMAT, node: process.version, hashes: hashFiles(root, readTree(root).present), passed: SUITE });
  const here = planWithReuse(root, mergeBaseOf(root, { base: "main" }), { fresh });
  assert.deepStrictEqual(planInChild(root, { base: "main", ...(fresh ? { fresh: true as const } : {}) }), here);
});

test("a base that is not a commit fails the run with the flag that fixes it, before any stage starts (HEY-389)", async () => {
  const { root } = built();
  await assert.rejects(main(["--base", "no-such-branch"], root), /Pass --base <ref>/);
  assert.equal(existsSync(join(root, "node_modules")), false, "no stage ran: each leaves its cache or record there");
});

test("the planner is handed a base that starts with a dash as the base it is (HEY-389)", () => {
  assert.throws(() => planInChild(built().root, { base: "-x" }), /none of -x is a commit here\. Pass --base <ref>/);
});

test("the planner runs with the Node flags the run was started with (HEY-389)", () => {
  const { root } = built();
  withNodeFlag("--require=/no-such-preload", () => assert.throws(() => planInChild(root, { base: "main" }), /no-such-preload/));
});

/** Run `check` as in a process that Node was started for with `flag`. */
function withNodeFlag(flag: string, check: NodeFlagCheck): void {
  const flags = process.execArgv;
  try {
    process.execArgv = [...flags, flag];
    check();
  } finally {
    process.execArgv = flags;
  }
}
