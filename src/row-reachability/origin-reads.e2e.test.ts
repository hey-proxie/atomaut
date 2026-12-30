/** Tests of `origin-reads.ts`. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

import { ABSENT_FIXTURE_SYMBOLS } from "@hey-proxie/toolchain/lib/fixture-symbols";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import type { ExitStatusError } from "../packaging/row-reachability/index.types.ts";
import type { CarrierCommit, GitEnvironment } from "../packaging/row-reachability/region-walk.e2e.types.ts";
import { skipsWithoutOriginMain } from "../packaging/row-reachability/row-reachability-fixture.ts";
import { refsCarryingSymbol,symbolOnMain } from "./origin-reads.ts";

test("#719: a branch is a named carrier only when it actually contains the symbol, anywhere in its tree", () => {
  if (skipsWithoutOriginMain()) return;
  assertCarrierOnItsOwnRef();
});

function assertCarrierOnItsOwnRef(): void {
  const environment = sandboxGitEnvironment();
  const FIXTURE_SYMBOL =
    ABSENT_FIXTURE_SYMBOLS["row-reachability.test.ts #719: the carrier fixture's symbol"];
  const REF = "refs/remotes/origin/row-reachability-fixture-719";
  const temporaryIndex = execFileSync("mktemp", { encoding: "utf8" }).trim();
  try {
    commitCarrierFixture({ env: environment, tmpIndex: temporaryIndex, symbol: FIXTURE_SYMBOL, ref: REF });
    assertCarrierOnlyWhereItLives(FIXTURE_SYMBOL, REF);
  } finally {
    try {
      execFileSync("git", ["update-ref", "-d", REF], { encoding: "utf8", env: environment });
    } catch {
      // never created -- nothing to remove
    }
    try {
      execFileSync("rm", ["-f", temporaryIndex]);
    } catch {
      // already gone
    }
  }
}

function commitCarrierFixture({ env, tmpIndex, symbol, ref }: CarrierCommit): void {
  assert.equal(symbolOnMain(symbol), false);
  const indexEnvironment = { ...env, GIT_INDEX_FILE: tmpIndex };
  execFileSync("git", ["read-tree", "origin/main"], { encoding: "utf8", env: indexEnvironment });
  const tree = carrierTree(env, indexEnvironment, symbol);
  const commit = execFileSync("git",
    ["-c", "user.name=row-reachability-fixture", "-c", "user.email=fixture@example.invalid",
      "commit-tree", tree, "-p", "origin/main", "-m",
      "row-reachability #719 fixture (throwaway, deleted at the end of this test)"],
    { encoding: "utf8", env }).trim();
  execFileSync("git", ["update-ref", ref, commit], { encoding: "utf8", env });
}

function carrierTree(environment: GitEnvironment, indexEnvironment: GitEnvironment, symbol: string): string {
  const blob = execFileSync("git", ["hash-object", "-w", "--stdin"],
    { encoding: "utf8", env: environment, input: `export const ${symbol} = true;\n` }).trim();
  execFileSync("git", ["update-index", "--add", "--cacheinfo", "100644", blob,
    "zz-row-reachability-fixture-719.mjs"], { encoding: "utf8", env: indexEnvironment });
  return execFileSync("git", ["write-tree"], { encoding: "utf8", env: indexEnvironment }).trim();
}

function assertCarrierOnlyWhereItLives(symbol: string, ref: string): void {
  assert.deepEqual(refsCarryingSymbol(symbol, [ref]), [ref],
    "the symbol lives in this ref's tree, in a file this fixture's Region never names -- a whole-tree "
    + "search must find it regardless of where it landed");
  assert.deepEqual(refsCarryingSymbol(symbol, ["origin/main"]), [],
    "and a ref that does not actually contain it must not be reported");
}

test("#772: an UNREADABLE ref throws rather than reporting the symbol absent", () => {
  const symbol = ["refsCarry", "ingSymbol"].join("");
  assert.throws(() => refsCarryingSymbol(symbol, ["origin/this-ref-does-not-exist"]),
    (error: unknown) => (error as ExitStatusError).status !== 1,
    "a ref git cannot read must not be silently reported as not carrying the symbol -- with no remote "
    + "branches fetched, that reads every row as STARTABLE");
});

test("#772 CONTROL: a real ref that genuinely lacks the symbol is still a plain, quiet no",
  () => {
  if (skipsWithoutOriginMain()) return;
  const absentEverywhere =
    ABSENT_FIXTURE_SYMBOLS["row-reachability.test.ts #772 CONTROL: the symbol no tree holds"];
  assert.deepEqual(refsCarryingSymbol(absentEverywhere, ["origin/main"]), [],
    "git grep's exit 1 is a genuine 'not present', and must stay a quiet empty result");
});
