/**
 * #411: A MERGE CAN DELETE WORK ALREADY ON `main` -- the guard's decisions, over what git would answer. The command over real history, and why the discriminator is what it is, is in `trunk-revert-guard.e2e.test.ts`.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  unexplainedDeletions, mergeParents, deletedPaths, branchTouchedPaths, main, EXIT, type GuardGit,
} from "../../trunk/trunk-revert-guard.ts";
import type { ConsoleRestore, ExitAndConsoleStub, JudgedRun, Merge } from "./trunk-revert-guard.types.ts";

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

test("a deletion no branch commit touched is refused, naming it and the restore command", () => {
  const { status, said } = judge({ deleted: ["a.ts"] });
  assert.equal(status, EXIT.REFUSE);
  assert.match(said, /REFUSING sha -- 1 deleted path/);
  assert.match(said, /a\.ts/);
  assert.match(said, /git checkout sha\^1 -- <path>/);
});

test("a merge passes when the branch touched every deletion, when it deletes nothing, and when it is no merge", () => {
  assertPasses({ deleted: ["a.ts"], touched: ["a.ts"] }, /explained by a real commit/);
  assertPasses({}, /deletes nothing/);
  assertPasses({ parents: "p1" }, /not a two-parent merge/);
});

function assertPasses(merge: Merge, why: RegExp): void {
  const { status, said } = judge(merge);
  assert.equal(status, EXIT.PASS, said);
  assert.match(said, why);
}

test("a question git cannot answer, and no `--merge`, are CANNOT ASK and never a pass", () => {
  for (const failing of ["fetch", "log", "diff"] as const) assertCannotAsk({ deleted: ["a.ts"], failing });
  assert.equal(judge({}, ["node", "guard"]).status, EXIT.CANNOT_ASK);
});

function assertCannotAsk(merge: Merge): void {
  const { status, said } = judge(merge);
  assert.equal(status, EXIT.CANNOT_ASK, `${merge.failing}: ${said}`);
  assert.match(said, /^CANNOT ASK: /);
}

/** What the command did with `merge` and the command line `argv`: the status it exited with and what it printed. */
function judge(merge: Merge, argv = ["node", "guard", "--merge=sha"]): JudgedRun {
  const said: string[] = [];
  const stub = stubExitAndConsole(said);
  runUntilExit(guardGit(merge), argv, stub.restore);
  return { status: stub.status(), said: said.join("\n") };
}

function guardGit({ parents = "p1 p2", deleted = [], touched = [], failing }: Merge): GuardGit {
  const answer = (arguments_: string[]): string => {
    if (arguments_[0] === failing) throw new Error(`${failing} failed`);
    if (arguments_[0] === "diff") return deleted.map((path) => `D\t${path}`).join("\n");
    if (arguments_.includes("--format=%P")) return parents;
    assert.deepEqual(arguments_.slice(0, 4), ["log", "--no-merges", "--oneline", "p1..p2"], "only the branch's own non-merge commits explain a deletion");
    return touched.includes(arguments_.at(-1)!) ? "abc1234 a commit" : "";
  };
  return { fetchOrigin: () => { if (failing === "fetch") throw new Error("fetch failed"); }, git: answer };
}

function runUntilExit(repository: GuardGit, argv: string[], restore: ConsoleRestore): void {
  try {
    main(repository, argv);
  } catch (error) {
    if ((error as Error).message !== "exit") throw error;
  } finally {
    restore();
  }
}

function stubExitAndConsole(said: string[]): ExitAndConsoleStub {
  const real = { exit: process.exit, log: console.log, error: console.error };
  let status: number | undefined;
  process.exit = ((code?: number) => { status ??= code; throw new Error("exit"); }) as typeof process.exit;
  console.log = console.error = (line: string) => void said.push(line);
  return {
    status: () => status,
    restore: () => {
      process.exit = real.exit;
      console.log = real.log;
      console.error = real.error;
    },
  };
}
