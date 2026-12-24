// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- nothing here reaches `gh`: `row-reachability.ts` asks the code host's rows for the issue fetch (A11-160), a path none of these tests take, and every one of them drives git against a real local tree or hands `startability` a facts object built here. The reads that module makes of GitHub (the pull request listing and the row's fields) are the plugin's to test (`plugins/github/rows/misc-rows.test.ts`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { subjectAndRegionFacts, symbolOnMain, refsCarryingSymbol, proveOriginMainReadable, onMain } from "../../row-reachability.ts";
import { declaredRegionFiles, regionPathsFromBody } from "../../region-paths.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { ABSENT_FIXTURE_SYMBOLS } from "@hey-proxie/toolchain/lib/fixture-symbols";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { branchTouching, commitFileIn, skipsWithoutOriginMain, syntheticRepo } from "./row-reachability-fixture.ts";
import { refFloorSkipped, refPopulationVerdict, remoteRefsBesidesMain } from "./ref-floor.ts";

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

type RepoFixture = { repo: string; run: (args: string[]) => string };
type CarrierFixture = RepoFixture & { subject: string };
type GhWalk = CarrierFixture & { body: string; deps: Parameters<typeof subjectAndRegionFacts>[1] };

test("#1566: BOTH halves ask the injected PR state, and `gh` is spawned only when none is injected -- in ANY checkout", () => {
  const SUBJECT = ABSENT_FIXTURE_SYMBOLS["row-reachability.test.ts #1566: the subject-half carrier's symbol"];
  const { repo, run, cleanup } = syntheticRepo();
  try {
    assertGhWalkOverRealRefs({ repo, run, subject: SUBJECT });
  } finally {
    rmSync(GH_MARKER, { force: true });
    cleanup();
  }
});

function assertGhWalkOverRealRefs(fixture: CarrierFixture): void {
  buildCarrierBranches(fixture);
  const walk = ghWalkFor(fixture);
  assertUnstubbedWalkReachesGh(walk);
  assertInjectedStateIsTheOnlyAsk(walk);
  assertLandedSubjectIsNotMissing(walk);
}

function buildCarrierBranches({ repo, run, subject }: CarrierFixture): void {
  branchTouching({ run, repo, name: "held", path: "docs/guide.md" });
  run(["checkout", "--quiet", "-b", "carrier", "origin/main"]);
  commitFileIn({ repo, run }, { file: "carrier.mjs", text: `export const ${subject} = true;\n`, message: "carry the subject" });
  run(["checkout", "--quiet", "main"]);
}

function ghWalkFor({ repo, run, subject }: CarrierFixture): GhWalk {
  const body = `## Region\n\n\`\`\`\ndocs/guide.md\n\`\`\`\n\nAbout \`${subject}\`.\n`;
  const deps = { run, refs: () => ["held", "carrier"],
    regionFiles: (b: string) => declaredRegionFiles(b, { rootFiles: new Set<string>() }) };
  return { repo, run, subject, body, deps };
}

function assertUnstubbedWalkReachesGh(walk: GhWalk): void {
  assert.equal(symbolOnMain(walk.subject, { run: walk.run }), false, "the subject must be absent from this repo's main");
  rmSync(GH_MARKER, { force: true });
  const unstubbed = withRecordingGh(() => subjectAndRegionFacts(walk.body, walk.deps));
  assert.notEqual(recordedGhCalls(), "", "with no state injected the walk must reach `gh` -- the recorder has to see it");
  assert.deepEqual(unstubbed.subjectsMissing.map((m: { name: string }) => m.name), [walk.subject],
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
  assert.deepEqual([...asked].sort(), ["carrier", "held"],
    `the injected state must be asked about both branches, once each: ${JSON.stringify(asked)}`);
  assert.deepEqual(facts.subjectsMissing.find((m: { name: string }) => m.name === walk.subject)?.refs, ["carrier (no PR)"],
    "the subject half names its carrier with the injected state's answer");
  assert.deepEqual(facts.heldRegions.map((h: { path: string }) => h.path), ["docs/guide.md"],
    "the held Region reads as held");
  assert.equal(recordedGhCalls(), "", "with the state injected, neither half may spawn `gh` -- the census is 0");
}

function assertLandedSubjectIsNotMissing(walk: GhWalk): void {
  walk.run(["checkout", "--quiet", "main"]);
  commitFileIn({ repo: walk.repo, run: walk.run }, { file: "landed.mjs", text: `export const ${walk.subject} = true;\n`, message: "the subject lands" });
  walk.run(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  const landed = subjectAndRegionFacts(walk.body, { ...walk.deps, state: () => "no PR" });
  assert.deepEqual(landed.subjectsMissing, [], "a subject on this repository's own main is not missing");
}

function withRecordingGh<T>(walk: () => T): T {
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
  const dir = tmpDir("a11y-1566-");
  writeFileSync(join(dir, "gh"), `#!/bin/sh\necho "$*" >> ${GH_MARKER}\nexit 97\n`);
  chmodSync(join(dir, "gh"), EXECUTABLE);
  return `${dir}:${process.env.PATH ?? ""}`;
}

test("#719: a branch is a named carrier only when it actually contains the symbol, anywhere in its tree", () => {
  if (skipsWithoutOriginMain()) return;
  assertCarrierOnItsOwnRef();
});

function assertCarrierOnItsOwnRef(): void {
  const env = sandboxGitEnv();
  const FIXTURE_SYMBOL =
    ABSENT_FIXTURE_SYMBOLS["row-reachability.test.ts #719: the carrier fixture's symbol"];
  const REF = "refs/remotes/origin/row-reachability-fixture-719";
  const tmpIndex = execFileSync("mktemp", { encoding: "utf8" }).trim();
  try {
    commitCarrierFixture({ env, tmpIndex, symbol: FIXTURE_SYMBOL, ref: REF });
    assertCarrierOnlyWhereItLives(FIXTURE_SYMBOL, REF);
  } finally {
    try {
      execFileSync("git", ["update-ref", "-d", REF], { encoding: "utf8", env });
    } catch {
      // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // never created -- nothing to remove
    }
    try {
      execFileSync("rm", ["-f", tmpIndex]);
    } catch {
      // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // already gone
    }
  }
}

type GitEnv = ReturnType<typeof sandboxGitEnv>;
type CarrierCommit = { env: GitEnv; tmpIndex: string; symbol: string; ref: string };

function commitCarrierFixture({ env, tmpIndex, symbol, ref }: CarrierCommit): void {
  assert.equal(symbolOnMain(symbol), false);
  const indexEnv = { ...env, GIT_INDEX_FILE: tmpIndex };
  execFileSync("git", ["read-tree", "origin/main"], { encoding: "utf8", env: indexEnv });
  const tree = carrierTree(env, indexEnv, symbol);
  const commit = execFileSync("git",
    ["-c", "user.name=row-reachability-fixture", "-c", "user.email=fixture@example.invalid",
      "commit-tree", tree, "-p", "origin/main", "-m",
      "row-reachability #719 fixture (throwaway, deleted at the end of this test)"],
    { encoding: "utf8", env }).trim();
  execFileSync("git", ["update-ref", ref, commit], { encoding: "utf8", env });
}

function carrierTree(env: GitEnv, indexEnv: GitEnv, symbol: string): string {
  const blob = execFileSync("git", ["hash-object", "-w", "--stdin"],
    { encoding: "utf8", env, input: `export const ${symbol} = true;\n` }).trim();
  execFileSync("git", ["update-index", "--add", "--cacheinfo", "100644", blob,
    "zz-row-reachability-fixture-719.mjs"], { encoding: "utf8", env: indexEnv });
  return execFileSync("git", ["write-tree"], { encoding: "utf8", env: indexEnv }).trim();
}

function assertCarrierOnlyWhereItLives(symbol: string, ref: string): void {
  assert.deepEqual(refsCarryingSymbol(symbol, [ref]), [ref],
    "the symbol lives in this ref's tree, in a file this fixture's Region never names -- a whole-tree "
    + "search must find it regardless of where it landed");
  assert.deepEqual(refsCarryingSymbol(symbol, ["origin/main"]), [],
    "and a ref that does not actually contain it must not be reported");
}

test("#772: an UNREADABLE ref throws rather than reporting the symbol absent", () => {
  const symbol = `refsCarry${"ingSymbol"}`;
  assert.throws(() => refsCarryingSymbol(symbol, ["origin/this-ref-does-not-exist"]),
    (error: unknown) => (error as { status?: number }).status !== 1,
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

test("#772: `onMain` THROWS when `origin/main` cannot be read -- it never reports the path absent", () => {
  const throwing = () => { throw new Error("fatal: bad revision"); };
  assert.throws(() => onMain("packages/lab/src/dataset-paths.mjs", { run: throwing }), /bad revision/,
    "an unreadable origin/main must reach main()'s CANNOT_ASK path, never `return false` -- `cat-file -e` "
    + "gives 128 for a missing PATH and a missing REVISION alike, so `false` here would report the whole "
    + "Region unlanded");
});

test("#772: proving `origin/main` is DRIVEN -- a `rev-parse` that fails must reach CANNOT_ASK", () => {
  assert.throws(() => proveOriginMainReadable({ run: () => { throw new Error("fatal: bad revision"); } }),
    /bad revision/, "an unreadable origin/main must throw out to main()'s CANNOT_ASK path");
  assert.doesNotThrow(() => proveOriginMainReadable({ run: () => "abc123" }),
    "and a readable one must not -- the guard is a refusal, not a wall");
});

const REGION_IS_A_DIRECTORY = "## Region\n\n```\ndocs/\n```\n";

test("#1054 ACCEPTANCE: a directory-prefix Region is SEARCHED -- the walk FINDS contention under it", () => {
  const { repo, run, cleanup } = syntheticRepo();
  try {
    assertDirectoryRegionHeld({ repo, run });
  } finally { cleanup(); }
});

function assertDirectoryRegionHeld({ repo, run }: RepoFixture): void {
  branchTouching({ run, repo, name: "feature", path: "docs/guide.md" });
  const facts = subjectAndRegionFacts(REGION_IS_A_DIRECTORY, {
    run, refs: () => ["feature"], state: () => "no PR",
    regionFiles: (body: string) => declaredRegionFiles(body, { rootFiles: new Set<string>() }),
  });
  assert.equal(facts.examined.region, 1, "the declared prefix must reach the walk as one entry");
  assert.deepEqual(facts.heldRegions.map((h: { path: string }) => h.path), ["docs/"],
    "a branch changing a file UNDER the declared directory holds that directory");
}

test("#1054 ACCEPTANCE, THE NEGATIVE CONTROL: the same walk says CLEAR when nothing is under the prefix", () => {
  const { repo, run, cleanup } = syntheticRepo();
  try {
    assertDirectoryRegionClear({ repo, run });
  } finally { cleanup(); }
});

function assertDirectoryRegionClear({ repo, run }: RepoFixture): void {
  branchTouching({ run, repo, name: "feature", path: "elsewhere.mjs" });
  const facts = subjectAndRegionFacts(REGION_IS_A_DIRECTORY, {
    run, refs: () => ["feature"], state: () => "no PR",
    regionFiles: (body: string) => declaredRegionFiles(body, { rootFiles: new Set<string>() }),
  });
  assert.equal(facts.examined.region, 1, "the prefix is still examined -- this is a clear answer, not an absent one");
  assert.deepEqual(facts.heldRegions, [], "a branch outside the declared directory holds nothing in it");
}

test("#1054: the two extractors read one Region section, and the CONTENTION half takes the declared one", () => {
  assertRegionReadersDiffer();
  assertSubjectAndContentionReadSeparately();
});

function assertRegionReadersDiffer(): void {
  assert.deepEqual(regionPathsFromBody(REGION_IS_A_DIRECTORY), [],
    "the prose scan cannot see a directory prefix -- that is the fact, not the bug");
  assert.deepEqual(declaredRegionFiles(REGION_IS_A_DIRECTORY, { rootFiles: new Set<string>() }), ["docs/"],
    "the declared reader can, since #941");
}

function assertSubjectAndContentionReadSeparately(): void {
  const { run, cleanup } = syntheticRepo();
  try {
    const facts = subjectAndRegionFacts(REGION_IS_A_DIRECTORY, { run, refs: () => [], state: () => "no PR" });
    assertSubjectAndRegionCounts(facts);
  } finally {
    cleanup();
  }
}

function assertSubjectAndRegionCounts(facts: ReturnType<typeof subjectAndRegionFacts>): void {
  assert.equal(facts.examined.paths, 0, "the subject half still reads the whole body and finds no source path");
  assert.equal(facts.examined.region, 1,
    "and the contention half reads the DECLARED section -- if these are ever equal again the copies have re-merged");
}

test("#1054: a path named ONLY in the row's prose is not contention", () => {
  const body = `${REGION_IS_A_DIRECTORY}\n\nThe guard also reads \`elsewhere.mjs\`, which is not ours.\n`;
  const { repo, run, cleanup } = syntheticRepo();
  try {
    const { facts, asked } = proseMentionFacts({ repo, run, body });
    assertProseMentionIgnored(facts, asked);
  } finally { cleanup(); }
});

function proseMentionFacts({ repo, run, body }: RepoFixture & { body: string }) {
  branchTouching({ run, repo, name: "feature", path: "elsewhere.mjs" });
  const asked: string[] = [];
  const facts = subjectAndRegionFacts(body, {
    run: recordingDiffs(run, asked), refs: () => ["feature"], state: () => "no PR",
    regionFiles: (b: string) => declaredRegionFiles(b, { rootFiles: new Set<string>() }),
  });
  return { facts, asked };
}

function recordingDiffs(run: (args: string[]) => string, asked: string[]): (args: string[]) => string {
  return (args: string[]) => {
    if (args[0] === "diff") {
      asked.push(args[args.length - 1]);
    }
    return run(args);
  };
}

function assertProseMentionIgnored(facts: ReturnType<typeof subjectAndRegionFacts>, asked: string[]): void {
  assert.deepEqual(facts.heldRegions, [], "the prose mention must not become a held region");
  assert.ok(!asked.includes("elsewhere.mjs"),
    "and it must never be ASKED about -- a clear answer about a path it queried would pass this by luck");
}
