/**
 * #411: A MERGE CAN DELETE WORK ALREADY ON `main` -- the guard's decisions, over what git would answer. The command over real history, and why the discriminator is what it is, is in `trunk-revert-guard.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { exitCodeOf } from "../../lib/processes/command-end.ts";
import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { branchTouchedPaths, deletedPaths, EXIT, type GuardGit, main, mergeParents, unexplainedDeletions } from "../../trunk/trunk-revert-guard.ts";
import type { JudgedRun, Merge } from "./trunk-revert-guard.types.ts";

test("unexplainedDeletions: a path no branch commit touched is unexplained", () => {
  const result = unexplainedDeletions({ deletedPaths: ["a.ts"], branchTouchedPaths: new Set() });
  assert.deepEqual(result, ["a.ts"]);
});

test("unexplainedDeletions: MUTATION TARGET -- a path the branch DID touch is explained, not reported", () => {
  const result = unexplainedDeletions({ deletedPaths: ["a.ts"], branchTouchedPaths: new Set(["a.ts"]) });
  assert.deepEqual(result, []);
});

test("unexplainedDeletions: a mixed set reports only the untouched ones", () => {
  const result = unexplainedDeletions({
    deletedPaths: ["a.ts", "b.ts", "c.ts"], branchTouchedPaths: new Set(["b.ts"]),
  });
  assert.deepEqual(result, ["a.ts", "c.ts"]);
});

test("unexplainedDeletions: no deleted paths at all reports nothing", () => {
  assert.deepEqual(unexplainedDeletions({ deletedPaths: [], branchTouchedPaths: new Set() }), []);
});

test("mergeParents: a two-parent commit returns both, in order", () => {
  assert.deepEqual(mergeParents("sha", () => "aaa bbb"), { p1: "aaa", p2: "bbb" });
});

test("mergeParents: an ordinary, single-parent commit returns null -- nothing to check", () => {
  assert.equal(mergeParents("sha", () => "aaa"), null);
});

test("mergeParents: a root commit (no parents) also returns null, not a crash", () => {
  assert.equal(mergeParents("sha", () => ""), null);
});

test("deletedPaths: reads D lines and strips the status prefix", () => {
  assert.deepEqual(deletedPaths("p1", "merge", () => "D\tone.ts\nM\ttwo.ts\nA\tthree.ts\nD\tfour.ts"), ["one.ts", "four.ts"]);
});

test("deletedPaths: no deletions at all is an empty list, not an error", () => {
  assert.deepEqual(deletedPaths("p1", "merge", () => "M\tone.ts\nA\ttwo.ts"), []);
});

test("branchTouchedPaths: a path with a non-empty log is touched", () => {
  const result = branchTouchedPaths("p1", "p2", { paths: ["a.ts"], git_: () => "abc123 some commit" });
  assert.deepEqual([...result], ["a.ts"]);
});

test("branchTouchedPaths: a path with an empty log is NOT touched", () => {
  const result = branchTouchedPaths("p1", "p2", { paths: ["a.ts"], git_: () => "" });
  assert.deepEqual([...result], []);
});

test("a deletion no branch commit touched is refused, naming it and the restore command", async () => {
  const { status, said } = await judge({ deleted: ["a.ts"] });
  assert.equal(status, EXIT.REFUSE);
  assert.match(said, /REFUSING sha -- 1 deleted path/);
  assert.match(said, /a\.ts/);
  assert.match(said, /git checkout sha\^1 -- <path>/);
});

test("a merge passes when the branch touched every deletion, when it deletes nothing, and when it is no merge", async () => {
  await assertPasses({ deleted: ["a.ts"], touched: ["a.ts"] }, /explained by a real commit/);
  await assertPasses({}, /deletes nothing/);
  await assertPasses({ parents: "p1" }, /not a two-parent merge/);
});

async function assertPasses(merge: Merge, why: RegExp): Promise<void> {
  const { status, said } = await judge(merge);
  assert.equal(status, EXIT.PASS, said);
  assert.match(said, why);
}

test("a question git cannot answer, and no `--merge`, are CANNOT ASK and never a pass", async () => {
  for (const failing of ["fetch", "log", "diff"] as const) await assertCannotAsk({ deleted: ["a.ts"], failing });
  const { status } = await judge({}, ["node", "guard"]);
  assert.equal(status, EXIT.CANNOT_ASK);
});

async function assertCannotAsk(merge: Merge): Promise<void> {
  const { status, said } = await judge(merge);
  assert.equal(status, EXIT.CANNOT_ASK, `${merge.failing}: ${said}`);
  assert.match(said, /^CANNOT ASK: /);
}

async function asksFor(merge: Merge, argv = ["node", "guard", "--merge=sha"]): Promise<string[]> {
  const asked: string[] = [];
  await judged(recording(guardGit(merge), asked), argv);
  return asked;
}

test("nothing is asked of git after the question that ends the command", async () => {
  assert.deepEqual(await asksFor({}, ["node", "guard"]), []);
  assert.deepEqual(await asksFor({ failing: "fetch" }), ["fetch"]);
  assert.deepEqual(await asksFor({ failing: "log" }), ["fetch", "log"]);
  assert.deepEqual(await asksFor({ parents: "p1" }), ["fetch", "log"]);
  assert.deepEqual(await asksFor({ failing: "diff" }), ["fetch", "log", "diff"]);
  assert.deepEqual(await asksFor({}), ["fetch", "log", "diff"]);
});

function recording(repository: GuardGit, asked: string[]): GuardGit {
  return {
    fetchOrigin: () => { asked.push("fetch"); repository.fetchOrigin(); },
    git: (arguments_) => { asked.push(arguments_[0]); return repository.git(arguments_); },
  };
}

/** What the command did with `merge` and the command line `argv`: the status it ended with and what it printed. */
async function judge(merge: Merge, argv = ["node", "guard", "--merge=sha"]): Promise<JudgedRun> {
  return judged(guardGit(merge), argv);
}

async function judged(repository: GuardGit, argv: string[]): Promise<JudgedRun> {
  const { status, stdout, stderr } = await inProcess(() => exitCodeOf(() => main(repository, argv)));
  return { status, said: `${stderr}${stdout}` };
}

function guardGit({ parents = "p1 p2", deleted = [], touched = [], failing }: Merge): GuardGit {
  const answer = (arguments_: string[]): string => {
    if (arguments_[0] === failing) throw new Error(`${failing} failed`);
    if (arguments_[0] === "diff") return deleted.map((path) => `D\t${path}`).join("\n");
    if (arguments_.includes("--format=%P")) return parents;
    assert.deepEqual(arguments_.slice(0, 4), ["log", "--no-merges", "--oneline", "p1..p2"], "only the branch's own non-merge commits explain a deletion");
    return touched.includes(present(arguments_.at(-1), "the path the git log was asked about")) ? "abc1234 a commit" : "";
  };
  return { fetchOrigin: () => { if (failing === "fetch") throw new Error("fetch failed"); }, git: answer };
}
