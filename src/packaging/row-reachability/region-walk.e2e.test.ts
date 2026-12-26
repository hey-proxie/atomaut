// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- real git over this checkout's own object database, and a recording `gh` first on `PATH`; nothing reaches GitHub
/**
 * The cases of the row walk that need the real thing: this checkout's own `origin/main` and refs, and a `gh` that would be spawned. The decisions of the walk are `region-walk.test.ts`'s.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { subjectAndRegionFacts, symbolOnMain, refsCarryingSymbol } from "../../row-reachability-program.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { ABSENT_FIXTURE_SYMBOLS } from "@hey-proxie/toolchain/lib/fixture-symbols";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { skipsWithoutOriginMain } from "./row-reachability-fixture.ts";
import { branchWith, commitTo, memoryRows } from "./row-git-memory.test.support.ts";
import { refFloorSkipped, refPopulationVerdict, remoteRefsBesidesMain } from "./ref-floor.ts";
import type { ExitStatusError } from "./index.types.ts";
import type { CarrierCommit, CarrierFixture, GhWalk, GitEnvironment, RecordedWalk } from "./region-walk.e2e.types.ts";

test("#719 REGRESSION: #687's real body, whose Region misses environmentKey's actual file", () => {
  if (skipsWithoutOriginMain()) return;
  const body = readFileSync(
    fileURLToPath(new URL("../fixtures/issue-687-body.txt", import.meta.url)), "utf8");
  const result = subjectAndRegionFacts(body, { state: () => "no PR" });
  assert.ok(result.examined.symbols > 0, "the fixture must actually name a symbol, or this proves nothing");
  const available = remoteRefsBesidesMain();
  if (!refFloorSkipped(available)) {
    assert.notEqual(refPopulationVerdict({ available, examined: result.examined.refs }), "vacuous",
      `this checkout holds ${available} remote-tracking branch(es) besides main, so a zero here means the `
      + "search read no population -- the same 'proves nothing' the symbol floor beside it guards against");
  }
  const missing = result.subjectsMissing.map((s) => s.name);
  assert.ok(!missing.includes("environmentKey"),
    "environmentKey has been on main all along (packages/lab/src/training/capture-cache.mjs); reporting "
    + `it missing is the exact bug this row fixes. Reported missing: ${JSON.stringify(missing)}`);
});

/**
 * #1566: THE WALK OVER REAL REFS NEVER SPAWNS `gh` -- proved with a branch that makes it try.
 *
 * worker-capture's local CI selection on #1513 logged three `gh pr list` calls from this file under a refusing
 * shim, and the suite still passed: `prState` turns a refused call into "PR state unreadable". Whether the calls
 * happened depended on who had pushed what -- #1513's branch changed a file #687's Region declares. So the branch
 * is BUILT here, under a disposable ref, and a `gh` that records being run is first on `PATH`.
 */
const GH_MARKER = join(tmpdir(), `a11y-1566-gh-ran.${process.pid}`);
/** Owner read/write/execute, group and others read/execute: a script `PATH` can run. */
const EXECUTABLE = 0o755;

test("#1566: BOTH halves ask the injected PR state, and `gh` is spawned only when none is injected -- in ANY checkout", () => {
  const SUBJECT = ABSENT_FIXTURE_SYMBOLS["row-reachability.test.ts #1566: the subject-half carrier's symbol"];
  try {
    assertGhWalkOverRealRefs({ ...memoryRows(), subject: SUBJECT });
  } finally {
    rmSync(GH_MARKER, { force: true });
  }
});

function assertGhWalkOverRealRefs(fixture: CarrierFixture): void {
  buildCarrierBranches(fixture);
  const walk = ghWalkFor(fixture);
  assertUnstubbedWalkReachesGh(walk);
  assertInjectedStateIsTheOnlyAsk(walk);
  assertLandedSubjectIsNotMissing(walk);
}

function buildCarrierBranches(fixture: CarrierFixture): void {
  branchWith(fixture, "held", { path: "docs/guide.md" });
  branchWith(fixture, "carrier", { path: "carrier.mjs", text: `export const ${fixture.subject} = true;\n` });
}

function ghWalkFor(fixture: CarrierFixture): GhWalk {
  const { run, subject } = fixture;
  const body = `## Region\n\n\`\`\`\ndocs/guide.md\n\`\`\`\n\nAbout \`${subject}\`.\n`;
  const dependencies = { run, refs: () => ["held", "carrier"],
    regionFiles: (b: string) => declaredRegionFiles(b, { rootFiles: new Set<string>() }) };
  return { ...fixture, body, deps: dependencies };
}

function assertUnstubbedWalkReachesGh(walk: GhWalk): void {
  assert.equal(symbolOnMain(walk.subject, { run: walk.run }), false, "the subject must be absent from this repo's main");
  rmSync(GH_MARKER, { force: true });
  const unstubbed = withRecordingGh(() => subjectAndRegionFacts(walk.body, walk.deps));
  assert.notEqual(recordedGhCalls(), "", "with no state injected the walk must reach `gh` -- the recorder has to see it");
  assert.deepEqual(unstubbed.subjectsMissing.map((m) => m.name), [walk.subject],
    "and the subject half ran: the fixture reaches line 533, not only the held Region");
}

function assertInjectedStateIsTheOnlyAsk(walk: GhWalk): void {
  const asked: string[] = [];
  const state = (ref: string) => {
    asked.push(ref);
    return "no PR";
  };
  rmSync(GH_MARKER, { force: true });
  const facts = withRecordingGh(() => subjectAndRegionFacts(walk.body, { ...walk.deps, state }));
  assert.deepEqual([...asked].toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["carrier", "held"],
    `the injected state must be asked about both branches, once each: ${JSON.stringify(asked)}`);
  assert.deepEqual(facts.subjectsMissing.find((m) => m.name === walk.subject)?.refs, ["carrier (no PR)"],
    "the subject half names its carrier with the injected state's answer");
  assert.deepEqual(facts.heldRegions.map((h) => h.path), ["docs/guide.md"],
    "the held Region reads as held");
  assert.equal(recordedGhCalls(), "", "with the state injected, neither half may spawn `gh` -- the census is 0");
}

function assertLandedSubjectIsNotMissing(walk: GhWalk): void {
  commitTo(walk, "landed.mjs", `export const ${walk.subject} = true;\n`);
  walk.publish();
  const landed = subjectAndRegionFacts(walk.body, { ...walk.deps, state: () => "no PR" });
  assert.deepEqual(landed.subjectsMissing, [], "a subject on this repository's own main is not missing");
}

function withRecordingGh<T>(walk: RecordedWalk<T>): T {
  const realPath = process.env.PATH;
  try {
    process.env.PATH = pathWithRecordingGh();
    return walk();
  } finally {
    process.env.PATH = realPath;
  }
}

function recordedGhCalls(): string {
  return existsSync(GH_MARKER) ? readFileSync(GH_MARKER, "utf8").trim() : "";
}

/** A `PATH` whose first entry holds a `gh` that records being run and fails, as the refusing shim does. */
function pathWithRecordingGh(): string {
  const directory = temporaryDirectory("a11y-1566-");
  writeFileSync(join(directory, "gh"), `#!/bin/sh\necho "$*" >> ${GH_MARKER}\nexit 97\n`);
  chmodSync(join(directory, "gh"), EXECUTABLE);
  return `${directory}:${process.env.PATH ?? ""}`;
}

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
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // never created -- nothing to remove
    }
    try {
      execFileSync("rm", ["-f", temporaryIndex]);
    } catch {
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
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
