/**
 * Fixture symbols that must be absent from main are never written as literals in this file, since git grep of origin/main would find them once this file merges; they come from ABSENT_FIXTURE_SYMBOLS instead, which fixture-absence-guard.test.ts checks against the tracked working tree.
 * The `blocked` label is read rather than the prose, since parsing a title for a blocker is coarse inference.
 * This check is consulted before every dispatch, and a version that refuses more gets distrusted and then not consulted at all.
 */
/**
 * A ROW'S LABELS DESCRIBE ITS CLASSIFICATION, NEVER ITS REACHABILITY (#177).
 *
 * Ready showed four unclaimed rows, none `fleet-gated`, so by every label the lane read fully pickable.
 * The honest pickable count was 3; on one earlier evening it was 1. **Every one of those rows was
 * correctly classified** — `ready`, not `fleet-gated`, nothing about the labels wrong. The classification
 * cannot express the fact, so the count is right about its labels and wrong about the work.
 *
 * THE CHECK IS "DOES THIS ROW'S SUBJECT EXIST ON `main` YET", not "is anyone else in these files", and
 * #186 is the case that forces the distinction: nobody is editing `board-summary-check.ts`, and the row
 * is unstartable anyway because `dirOnOriginMain` — the function it is entirely about — exists on one
 * unmerged branch and nowhere else. A region check alone scores that CLEAR.
 *
 * Driven against the pure verdict: the states worth testing are combinations of lookup results, and
 * arranging them against real refs would mean creating branches at the moment the test runs.
 */
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- nothing here reaches `gh`: `row-reachability.ts` asks the code host's rows for the issue fetch (A11-160), a path none of these tests take, and every one of them drives git against a real local tree or hands `startability` a facts object built here. The reads that module makes of GitHub (the pull request listing and the row's fields) are the plugin's to test (`plugins/github/rows/misc-rows.test.ts`).
import { test } from "node:test";
import { testEach } from "../lib/test-each.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { startability, subjectAndRegionFacts, symbolOnMain, refsCarryingSymbol, proveOriginMainReadable, onMain,
  heldRefsSummary } from "../row-reachability.ts";
import { declaredRegionFiles, declaresNoCommit, regionPathsFromBody } from "../region-paths.ts";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, realpathSync, chmodSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { ABSENT_FIXTURE_SYMBOLS } from "@hey-proxie/toolchain/lib/fixture-symbols";
import { tmpDir } from "../lib/tmp-fixture.ts";

const examined = { paths: 3, symbols: 2, region: 3 };
const clear = { row: 189, subjectsMissing: [], heldRegions: [], examined };


test("a held region is reported but does NOT block — it is a merge cost, not a blocker", () => {
  const verdict = startability({
    ...clear, heldRegions: [{ path: "packages/agent-org/src/row-claim.ts", refs: ["origin/agent/x"] }],
  });
  assert.equal(verdict.code, 0, "contention is worth knowing and is not a reason to refuse the row");
  assert.match(verdict.lines.join("\n"), /REGION HELD/);
  assert.match(verdict.lines.join("\n"), /merge cost, not a blocker/);
});

test("a clear row is STARTABLE and says what it examined", () => {
  const verdict = startability(clear);
  assert.equal(verdict.code, 0);
  assert.match(verdict.lines.join("\n"), /STARTABLE/);
  assert.match(verdict.lines.join("\n"),
    /3 path\(s\), 2 symbol\(s\), 3 declared region entr\(ies\), \d+ unmerged ref\(s\) examined/,
    "a count of what was looked at, or 'startable' is indistinguishable from 'nothing was checked' -- and "
    + "#1054: EACH population separately, because one symbol used to certify a region nothing had read");
});

test("#772: ZERO unmerged refs is reported, because the search then had nothing to look at", () => {
  const noRefs = { ...clear, examined: { ...clear.examined, refs: 0 } };
  const said = startability(noRefs).lines.join("\n");
  assert.equal(startability(noRefs).code, 0, "zero refs is legitimate -- a fresh clone -- not a refusal");
  assert.match(said, /fetched NO unmerged remote branches/,
    "the narrowness must be visible: STARTABLE from an unsearched population reads exactly like STARTABLE "
    + "from a clean one");
  assert.doesNotMatch(startability({ ...clear, examined: { ...clear.examined, refs: 4 } }).lines.join("\n"),
    /fetched NO unmerged/, "and it must not fire when there was a population to search");
});

test("EXAMINED NOTHING is inconclusive, never startable — the sharpest case here", () => {
  const verdict = startability({ ...clear, examined: { paths: 0, symbols: 0 } });
  assert.equal(verdict.code, 2);
  assert.match(verdict.lines.join("\n"), /names no source path and no symbol/);
});

test("a failed lookup is inconclusive, and must never read as startable", () => {
  for (const broken of [{ subjectsMissing: null }, { heldRegions: null }]) {
    const verdict = startability({ ...clear, ...broken });
    assert.equal(verdict.code, 2, "null is 'I could not ask', never 'there is nothing there'");
    assert.match(verdict.lines.join("\n"), /CANNOT SAY/);
  }
});

test("both faults at once are reported separately, and the blocker wins the exit code", () => {
  const verdict = startability({
    ...clear, row: 171,
    subjectsMissing: [{ name: "formInputs", refs: ["origin/agent/identify-input-purpose-79"] }],
    heldRegions: [{ path: "packages/judge/src/coverage.ts", refs: ["origin/agent/identify-input-purpose-79"] }],
  });
  assert.equal(verdict.code, 1);
  const text = verdict.lines.join("\n");
  assert.match(text, /SUBJECT NOT ON main/);
  assert.match(text, /REGION HELD/);
  assert.doesNotMatch(text, /is STARTABLE/,
    "a blocked row must not also print the startable sentence -- one verdict per run");
});

test("a blocking ref carries its PR state, so 'wait' and 'nobody is coming' are distinguishable", () => {
  const abandoned = startability({
    ...clear, row: 171,
    subjectsMissing: [{ name: "formInputs",
      refs: ["origin/agent/identify-input-purpose-79 (PR #89 CLOSED)"] }],
    heldRegions: [],
  });
  assert.match(abandoned.lines.join("\n"), /PR #89 CLOSED/,
    "a reader following an abandoned branch needs to know it is abandoned before they wait on it");

  const waiting = startability({
    ...clear, row: 186,
    subjectsMissing: [{ name: "dirOnOriginMain", refs: ["origin/pm/reported-directory-159 (PR #172 OPEN)"] }],
    heldRegions: [],
  });
  assert.match(waiting.lines.join("\n"), /PR #172 OPEN/);

  assert.equal(abandoned.code, waiting.code,
    "the VERDICT is the same in both -- the subject is not on main either way. Only the reader can decide "
    + "whether an abandoned blocker is a blocker, and this tool must not decide it for them");
});

test("the `blocked` label is read, and STARTABLE says what it did not check", () => {
  const blocked = startability({ ...clear, row: 77, blockedLabel: true });
  assert.equal(blocked.code, 1, "a row somebody has recorded as blocked must not read as startable");
  assert.match(blocked.lines.join("\n"), /CARRIES THE `blocked` LABEL/);

  const startable = startability(clear);
  assert.equal(startable.code, 0);
  assert.match(startable.lines.join("\n"), /never "nothing blocks this"/,
    "STARTABLE must name its own limit, or it is read as a wider claim than it makes");
});

test("a CLOSED row is refused outright, and the region check is not even consulted", () => {
  const verdict = startability({
    ...clear, row: 83, state: "CLOSED", closedAt: "2026-09-07T03:17:43Z",
    subjectsMissing: [], heldRegions: [],
  });
  assert.equal(verdict.code, 1);
  const text = verdict.lines.join("\n");
  assert.match(text, /#83 IS CLOSED \(2026-09-07T03:17:43Z\)/, "it names the state and when");
  assert.doesNotMatch(text, /STARTABLE/,
    "a closed row must not print a startable verdict at all -- a caveat beside one is still a green light");
  assert.match(text, /BECAUSE the work landed/,
    "and it must say WHY the region being clear is not evidence here, or the next reader re-derives it");
});

test("an OPEN row's output is unchanged — refusing more is not automatically better", () => {
  const open = startability({ ...clear, state: "OPEN" });
  const stateless = startability(clear);
  assert.equal(open.code, 0);
  assert.deepEqual(open.lines, stateless.lines,
    "adding the state check must not change what an open row prints");
});

test("a held region names each branch's PR state, and `no PR` stays its own answer", () => {
  const verdict = startability({
    ...clear,
    heldRegions: [{ path: "packages/evidence/src/verify.ts", refs: [
      "origin/agent/identify-input-purpose-79 (PR #89 CLOSED)",
      "origin/agent/same-document-resolved-url (no PR)",
    ] }],
  });
  const text = verdict.lines.join("\n");
  assert.match(text, /PR #89 CLOSED/, "nobody is coming");
  assert.match(text, /\(no PR\)/, "unproposed is not abandoned, and must not read as either of the others");
  assert.equal(verdict.code, 0, "contention is still a merge cost, not a blocker -- decorating it changes nothing");
});

testEach("THE #186 CASE: the subject does not exist on main, and no region check would see it", [
  {
    name: "#186: the subject is not on main",
    input: {
      ...clear, row: 186,
      subjectsMissing: [{ name: "dirOnOriginMain", refs: ["origin/pm/reported-directory-159"] }],
      heldRegions: [],
    },
    code: 1,
    codeMessage: "a row about code that has not landed is not startable",
    says: [
      { pattern: /SUBJECT NOT ON main: `dirOnOriginMain`/ },
      {
        pattern: /origin\/pm\/reported-directory-159/,
        message: "it must NAME the ref -- 'blocked' and 'blocked on X' are different instructions",
      },
      { pattern: /editing somebody's open work/, message: "and say why building on that branch is not simply the workaround" },
    ],
    notSays: [],
  },
  {
    name: "a row whose Region is PROSE is told so, and NOT told to add a Region it already has",
    input: { ...clear, examined: { paths: 0, symbols: 0, prose: 1 } },
    code: 2,
    codeMessage: "still inconclusive -- this checks code and cannot judge a document",
    says: [
      { pattern: /names 1 document\(s\)/ },
      {
        pattern: /NOT a missing Region: do not add one/,
        message: "the whole point: its author filled the field in correctly and must not be sent back to it",
      },
    ],
    notSays: [
      { pattern: /names no source path/, message: "that is the OTHER sentence, for a row that named nothing at all" },
    ],
  },
], (scenario) => {
  const verdict = startability(scenario.input);
  assert.equal(verdict.code, scenario.code, scenario.codeMessage);
  const text = verdict.lines.join("\n");
  for (const s of scenario.says) assert.match(text, s.pattern, s.message);
  for (const s of scenario.notSays) assert.doesNotMatch(text, s.pattern, s.message);
});

test("a row that named nothing at all still gets the original sentence", () => {
  const verdict = startability({ ...clear, examined: { paths: 0, symbols: 0, prose: 0 } });
  assert.equal(verdict.code, 2);
  assert.match(verdict.lines.join("\n"), /names no source path and no symbol/);
  assert.doesNotMatch(verdict.lines.join("\n"), /document\(s\)/,
    "collapsing the two is what made the docs message wrong; keep them apart in both directions");
});

/**
 * Checked at RUN time and reported, never as a `{ skip }` option: a skipped test is invisible in an
 * ordinary run and reads as "not applicable", and this one is skipped for a reason a reader needs — the
 * checkout has no `origin/main`, so the real-object-database tests below cannot be asked at all.
 */
function skipsWithoutOriginMain(): boolean {
  if (originMainReadable()) return false;
  console.error("SKIPPED (no `origin/main` in this checkout, as CI's acceptance job has none): this test "
    + "drives the real object database, and a ref it cannot read is not a result it can assert on.");
  return true;
}

/**
 * #719: `row-reachability` asked "is this symbol in the files the row NAMES" and reported the answer as
 * "is this symbol on `main`" — a different question its own Region cannot always answer, because a row's
 * extracted Region can miss a real file (a bare filename after a full path, a glob) without the row being
 * wrong about anything.
 *
 * THE REGRESSION FIXTURE IS #687's REAL BODY, VERBATIM (`fixtures/issue-687-body.txt`) — the case nobody
 * wrote, and the reason the existing population of hand-built fixtures above never caught this. Its own
 * Region names five things; `regionPathsFromBody` recovers three, and `environmentKey` — real, and on
 * `main` at `packages/lab/src/training/capture-cache.mjs` the entire time — lives in one of the two it
 * misses. `facts()`/`subjectAndRegionFacts()` are the actual mechanism (`startability` above is the pure
 * verdict one level up, already exercised against hand-built facts; this is the layer that computes them).
 *
 * These tests drive `subjectAndRegionFacts` against the real `origin/main` and real remote refs in
 * whatever checkout runs them, exactly as `facts()` does live — no live `gh issue view` in the test itself
 * (the body is a saved snapshot, so an edit to the real #687 cannot make this test flaky), but a real `git
 * grep` against a real, shared object database, the same choice `pre-push-resolve-toward-main.test.ts`
 * makes for the same reason: a guard whose fixture is invented is one nobody has seen bite.
 */
/**
 * Is `origin/main` a readable ref HERE? — #772, and the answer is not always yes.
 *
 * CI's acceptance job checks out the PR's merge ref and has no `origin/main`: measured, `git grep … 
 * origin/main` there is `fatal: ambiguous argument 'origin/main': unknown revision`. The tests below drive
 * the real object database deliberately — a guard whose fixture is invented is one nobody has seen bite —
 * but that choice means the ref they need can be absent, and **before #772 those runs passed anyway**,
 * because an unreadable ref returned the same empty list as a ref that genuinely lacked the symbol. Three
 * assertions in this file were green in CI for that reason, which is the very conflation the row fixes.
 *
 * So they SKIP LOUDLY where the ref is missing, rather than asserting against an environment they do not
 * have — and rather than passing for a reason that has nothing to do with what they claim.
 */
function originMainReadable(): boolean {
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", "origin/main"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return true;
  } catch {
    return false;
  }
}

/**
 * #1064: THE REF POPULATION, AND WHY ITS FLOOR NEEDS THE SAME TREATMENT `origin/main` GOT.
 *
 * The floor below asserts `examined.refs > 0`, and #772 added it for a reason that is still right: `const
 * refs = []` keeps the spelling, keeps the count, and reports zero for every row for ever. **An empty
 * population must not read as a clean result.**
 *
 * But it was asserting against an environment CI does not have. `actions/checkout` fetches the pull
 * request's ref and its base -- not the other ~290 `origin/agent/*` -- so the count is legitimately zero
 * and the test failed on the checkout rather than on the code. Measured: `docs` was red on #1057 (whose
 * tree predates #1056) and on #1062, both `not ok 2078`, and #1057 MERGED through it.
 *
 * So: the sibling of `skipsWithoutOriginMain`, one population along. A ref population it cannot have is
 * not a result it can assert on either.
 *
 * WHAT MAKES THE READ NON-CIRCULAR, AND MY FIRST ANSWER WAS WRONG. I wrote that this asks "a different
 * question", and it did -- through a BYTE-IDENTICAL invocation and filter:
 *
 *     the subject   git for-each-ref --format=%(refname:short) refs/remotes/origin   (row-reachability.ts)
 *                     .filter(r => r && r !== "origin/main" && !r.startsWith("origin/HEAD"))
 *     the guard     the same command, the same filter
 *
 * worker-capture reviewing #1070: **circular with an extra step, and the step is zero-width.** A defect in
 * `unmergedRefs` -- a wrong refspec, a filter eating too much -- makes the subject see zero AND this
 * report zero available, and the test then SKIPS BY NAME saying the checkout cannot hold a population,
 * when the truth is the function under test cannot see the population that is there. **A skip nobody can
 * second-guess reports as "not applicable".**
 *
 * So it takes a DIFFERENT ROUTE to the same store. `git branch -r` and `for-each-ref refs/remotes/origin`
 * read the same refs and do not agree on how many there are -- measured here, 313 against 302, because
 * `branch -r` renders the `origin/HEAD -> origin/main` symref as a line and formats differently. **The
 * assertion is not that the counts match; it is that a route the subject does not use also finds refs
 * here.** Two commands cannot both be wrong in the same way, which is the only property this needs.
 *
 * The class it protects against is a wrong invocation, not a corrupt ref database -- if the store itself
 * is unreadable both routes return nothing and the skip is then correct.
 *
 * AND A NOTE ON THE NAME, because the message below inherits it. `unmergedRefs()` enumerates
 * `refs/remotes/origin` minus `origin/main` and `origin/HEAD` -- it never asks whether anything is
 * MERGED. A branch fully landed on main is in that list. The floor's own failure text says "this checkout
 * has unmerged remote branches", which is a claim the function does not compute; this file cannot fix the
 * name (out of #1064's Region) and will not repeat it.
 * @param given the options
 * @param given.run the listing of remote branches, `git branch -r` by default
 */
export function remoteRefsBesidesMain(
  { run = defaultRemoteBranchListing }: { run?: () => string } = {},
): number {
  try {
    return run().split("\n").map((r) => r.trim())
      .filter((r) => r && r !== "origin/main" && !r.startsWith("origin/HEAD")).length;
  } catch {
    return 0;
  }
}

/** DELIBERATELY NOT the subject's `for-each-ref` -- see the header above for why the difference is the
 *  whole point. `branch -r` indents and renders the HEAD symref as `origin/HEAD -> origin/main`. */
export const defaultRemoteBranchListing = (): string =>
  execFileSync("git", ["branch", "-r"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/**
 * #1064: `"skip"` when the checkout cannot hold a population, `"held"` when the floor is satisfied,
 * `"vacuous"` when there is a population to search and the search returned nothing.
 *
 * PURE, so both directions are drivable. A skip proved only by running in an environment that happens to
 * lack refs is a skip proved to be quiet, which is the defect this row is about wearing a different hat.
 * @param given the counts to judge
 * @param given.available the remote-tracking branches besides main
 * @param given.examined the refs the search read, or undefined when none was reported
 */
export function refPopulationVerdict(
  { available, examined }: { available: number; examined: number | undefined },
): "skip" | "held" | "vacuous" {
  if (available === 0) return "skip";
  return examined !== undefined && examined > 0 ? "held" : "vacuous";
}

/**
 * Reported at RUN time and never as a `{ skip }` option, for `skipsWithoutOriginMain`'s reason: a skipped
 * test is invisible in an ordinary run and reads as "not applicable", and this one is skipped for a reason
 * a reader needs.
 * @param available the remote-tracking branches besides main
 * @param given the options
 * @param given.warn where the skip message is written
 */
export function refFloorSkipped(available: number, { warn = console.error } = {}): boolean {
  if (available > 0) return false;
  warn("SKIPPED, ref-population floor only (this checkout holds no remote-tracking branch under "
    + "`origin/` besides main, as a CI checkout does not): a zero here is explained by the checkout, so "
    + "the floor can tell nothing from it. The rest of this test still ran.");
  return true;
}

test("#719 REGRESSION: #687's real body, whose Region misses environmentKey's actual file", () => {
  if (skipsWithoutOriginMain()) return;
  const body = readFileSync(
    fileURLToPath(new URL("./fixtures/issue-687-body.txt", import.meta.url)), "utf8");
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

/** A `PATH` whose first entry holds a `gh` that records being run and fails, as the refusing shim does. */
function pathWithRecordingGh(): string {
  const dir = tmpDir("a11y-1566-");
  writeFileSync(join(dir, "gh"), `#!/bin/sh\necho "$*" >> ${GH_MARKER}\nexit 97\n`);
  chmodSync(join(dir, "gh"), EXECUTABLE);
  return `${dir}:${process.env.PATH ?? ""}`;
}

test("#1566: BOTH halves ask the injected PR state, and `gh` is spawned only when none is injected -- in ANY checkout", () => {
  const SUBJECT = ABSENT_FIXTURE_SYMBOLS["row-reachability.test.ts #1566: the subject-half carrier's symbol"];
  const { repo, run, cleanup } = syntheticRepo();
  const realPath = process.env.PATH;
  const recorded = (): string => (existsSync(GH_MARKER) ? readFileSync(GH_MARKER, "utf8").trim() : "");
  try {
    branchTouching(run, repo, "held", "docs/guide.md");
    run(["checkout", "--quiet", "-b", "carrier", "origin/main"]);
    commitFileIn({ repo, run }, { file: "carrier.mjs", text: `export const ${SUBJECT} = true;\n`, message: "carry the subject" });
    run(["checkout", "--quiet", "main"]);
    const body = `## Region\n\n\`\`\`\ndocs/guide.md\n\`\`\`\n\nAbout \`${SUBJECT}\`.\n`;
    const deps = { run, refs: () => ["held", "carrier"],
      regionFiles: (b: string) => declaredRegionFiles(b, { rootFiles: new Set<string>() }) };
    assert.equal(symbolOnMain(SUBJECT, { run }), false, "the subject must be absent from this repo's main");

    rmSync(GH_MARKER, { force: true });
    process.env.PATH = pathWithRecordingGh();
    const unstubbed = subjectAndRegionFacts(body, deps);
    process.env.PATH = realPath;
    assert.notEqual(recorded(), "", "with no state injected the walk must reach `gh` -- the recorder has to see it");
    assert.deepEqual(unstubbed.subjectsMissing.map((m: { name: string }) => m.name), [SUBJECT],
      "and the subject half ran: the fixture reaches line 533, not only the held Region");

    rmSync(GH_MARKER, { force: true });
    const asked: string[] = [];
    process.env.PATH = pathWithRecordingGh();
    const facts = subjectAndRegionFacts(body, { ...deps, state: (ref: string) => { asked.push(ref); return "no PR"; } });
    process.env.PATH = realPath;

    assert.deepEqual([...asked].sort(), ["carrier", "held"],
      `the injected state must be asked about both branches, once each: ${JSON.stringify(asked)}`);
    assert.deepEqual(facts.subjectsMissing.find((m: { name: string }) => m.name === SUBJECT)?.refs, ["carrier (no PR)"],
      "the subject half names its carrier with the injected state's answer");
    assert.deepEqual(facts.heldRegions.map((h: { path: string }) => h.path), ["docs/guide.md"],
      "the held Region reads as held");
    assert.equal(recorded(), "", "with the state injected, neither half may spawn `gh` -- the census is 0");

    run(["checkout", "--quiet", "main"]);
    commitFileIn({ repo, run }, { file: "landed.mjs", text: `export const ${SUBJECT} = true;\n`, message: "the subject lands" });
    run(["update-ref", "refs/remotes/origin/main", "HEAD"]);
    const landed = subjectAndRegionFacts(body, { ...deps, state: () => "no PR" });
    assert.deepEqual(landed.subjectsMissing, [], "a subject on this repository's own main is not missing");
  } finally {
    process.env.PATH = realPath;
    rmSync(GH_MARKER, { force: true });
    cleanup();
  }
});



test("#719: a branch is a named carrier only when it actually contains the symbol, anywhere in its tree", () => {
  if (skipsWithoutOriginMain()) return;
  const env = sandboxGitEnv();
  const FIXTURE_SYMBOL =
    ABSENT_FIXTURE_SYMBOLS["row-reachability.test.ts #719: the carrier fixture's symbol"];
  const REF = "refs/remotes/origin/row-reachability-fixture-719";
  const tmpIndex = execFileSync("mktemp", { encoding: "utf8" }).trim();
  try {
    assert.equal(symbolOnMain(FIXTURE_SYMBOL), false);

    const indexEnv = { ...env, GIT_INDEX_FILE: tmpIndex };
    execFileSync("git", ["read-tree", "origin/main"], { encoding: "utf8", env: indexEnv });
    const blob = execFileSync("git", ["hash-object", "-w", "--stdin"],
      { encoding: "utf8", env, input: `export const ${FIXTURE_SYMBOL} = true;\n` }).trim();
    execFileSync("git", ["update-index", "--add", "--cacheinfo", "100644", blob,
      "zz-row-reachability-fixture-719.mjs"], { encoding: "utf8", env: indexEnv });
    const tree = execFileSync("git", ["write-tree"], { encoding: "utf8", env: indexEnv }).trim();
    const commit = execFileSync("git",
      ["-c", "user.name=row-reachability-fixture", "-c", "user.email=fixture@example.invalid",
        "commit-tree", tree, "-p", "origin/main", "-m",
        "row-reachability #719 fixture (throwaway, deleted at the end of this test)"],
      { encoding: "utf8", env }).trim();
    execFileSync("git", ["update-ref", REF, commit], { encoding: "utf8", env });

    assert.deepEqual(refsCarryingSymbol(FIXTURE_SYMBOL, [REF]), [REF],
      "the symbol lives in this ref's tree, in a file this fixture's Region never names -- a whole-tree "
      + "search must find it regardless of where it landed");
    assert.deepEqual(refsCarryingSymbol(FIXTURE_SYMBOL, ["origin/main"]), [],
      "and a ref that does not actually contain it must not be reported");
  } finally {
    try { execFileSync("git", ["update-ref", "-d", REF], { encoding: "utf8", env }); }
    catch {
      // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // never created -- nothing to remove
    }
    try { execFileSync("rm", ["-f", tmpIndex]); } catch {
      // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // already gone
    }
  }
});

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



/**
 * A real git repository with a real `origin/main`, so the two-diff conjunction is exercised, not faked.
 * It also keeps the test off the checkout's own `origin/main`, which a fresh clone may lack.
 */
function syntheticRepo(): { repo: string; run: (args: string[]) => string; cleanup: () => void } {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "a11y-region-walk-")));
  const run = (args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", env: sandboxGitEnv(), stdio: "pipe" });
  run(["init", "--quiet", "-b", "main"]);
  run(["config", "user.email", "t@t"]);
  run(["config", "user.name", "t"]);
  mkdirSync(resolve(repo, "docs"));
  writeFileSync(resolve(repo, "docs/guide.md"), "one\n");
  writeFileSync(resolve(repo, "elsewhere.mjs"), "export const a = 1;\n");
  run(["add", "-A"]);
  run(["commit", "--quiet", "-m", "base"]);
  run(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  return { repo, run, cleanup: () => rmSync(repo, { recursive: true, force: true }) };
}

/**
 * Writes `file` with `text` into the fixture's repository and commits it with `message`, on whatever branch is checked out.
 * @param fixture the repository to commit in, with the git runner for it
 * @param fixture.repo the repository's path
 * @param fixture.run the git runner for that repository
 * @param spec the file, its text and the commit message
 * @param spec.file the path to write, relative to the repository
 * @param spec.text the contents to write
 * @param spec.message the commit message
 */
function commitFileIn(fixture: { repo: string, run: (args: string[]) => string }, spec: { file: string, text: string, message: string }) {
  writeFileSync(resolve(fixture.repo, spec.file), spec.text);
  fixture.run(["add", "-A"]);
  fixture.run(["commit", "--quiet", "-m", spec.message]);
}

/**
 * A branch off `origin/main` that changes `path`, left unmerged.
 * @param run the git runner for the fixture's repository
 * @param repo the fixture's repository path
 * @param name the branch to create
 * @param path the file the branch changes
 */
function branchTouching(run: (args: string[]) => string, repo: string, name: string, path: string): void {
  run(["checkout", "--quiet", "-b", name, "origin/main"]);
  writeFileSync(resolve(repo, path), "changed\n");
  run(["add", "-A"]);
  run(["commit", "--quiet", "-m", `touch ${path}`]);
  run(["checkout", "--quiet", "main"]);
}

const REGION_IS_A_DIRECTORY = "## Region\n\n```\ndocs/\n```\n";

test("#1054 ACCEPTANCE: a directory-prefix Region is SEARCHED -- the walk FINDS contention under it", () => {
  const { repo, run, cleanup } = syntheticRepo();
  try {
    branchTouching(run, repo, "feature", "docs/guide.md");
    const facts = subjectAndRegionFacts(REGION_IS_A_DIRECTORY, {
      run, refs: () => ["feature"], state: () => "no PR",
      regionFiles: (body: string) => declaredRegionFiles(body, { rootFiles: new Set<string>() }),
    });
    assert.equal(facts.examined.region, 1, "the declared prefix must reach the walk as one entry");
    assert.deepEqual(facts.heldRegions.map((h: { path: string }) => h.path), ["docs/"],
      "a branch changing a file UNDER the declared directory holds that directory");
  } finally { cleanup(); }
});

test("#1054 ACCEPTANCE, THE NEGATIVE CONTROL: the same walk says CLEAR when nothing is under the prefix", () => {
  const { repo, run, cleanup } = syntheticRepo();
  try {
    branchTouching(run, repo, "feature", "elsewhere.mjs");
    const facts = subjectAndRegionFacts(REGION_IS_A_DIRECTORY, {
      run, refs: () => ["feature"], state: () => "no PR",
      regionFiles: (body: string) => declaredRegionFiles(body, { rootFiles: new Set<string>() }),
    });
    assert.equal(facts.examined.region, 1, "the prefix is still examined -- this is a clear answer, not an absent one");
    assert.deepEqual(facts.heldRegions, [], "a branch outside the declared directory holds nothing in it");
  } finally { cleanup(); }
});

test("#1054: the two extractors read one Region section, and the CONTENTION half takes the declared one", () => {
  assert.deepEqual(regionPathsFromBody(REGION_IS_A_DIRECTORY), [],
    "the prose scan cannot see a directory prefix -- that is the fact, not the bug");
  assert.deepEqual(declaredRegionFiles(REGION_IS_A_DIRECTORY, { rootFiles: new Set<string>() }), ["docs/"],
    "the declared reader can, since #941");
  const { run, cleanup } = syntheticRepo();
  try {
    const facts = subjectAndRegionFacts(REGION_IS_A_DIRECTORY, { run, refs: () => [], state: () => "no PR" });
    assert.equal(facts.examined.paths, 0, "the subject half still reads the whole body and finds no source path");
    assert.equal(facts.examined.region, 1,
      "and the contention half reads the DECLARED section -- if these are ever equal again the copies have re-merged");
  } finally { cleanup(); }
});

test("#1054: a path named ONLY in the row's prose is not contention", () => {
  const body = `${REGION_IS_A_DIRECTORY}\n\nThe guard also reads \`elsewhere.mjs\`, which is not ours.\n`;
  const { repo, run, cleanup } = syntheticRepo();
  try {
    branchTouching(run, repo, "feature", "elsewhere.mjs");
    const asked: string[] = [];
    const spy = (args: string[]) => { if (args[0] === "diff") asked.push(args[args.length - 1]); return run(args); };
    const facts = subjectAndRegionFacts(body, {
      run: spy, refs: () => ["feature"], state: () => "no PR",
      regionFiles: (b: string) => declaredRegionFiles(b, { rootFiles: new Set<string>() }),
    });
    assert.deepEqual(facts.heldRegions, [], "the prose mention must not become a held region");
    assert.ok(!asked.includes("elsewhere.mjs"),
      "and it must never be ASKED about -- a clear answer about a path it queried would pass this by luck");
  } finally { cleanup(); }
});

test("#1054 MUTATION TARGET: one symbol must not certify a region nothing examined", () => {
  const verdict = startability({
    row: 907, subjectsMissing: [], heldRegions: [], state: "OPEN",
    examined: { paths: 0, symbols: 1, prose: 1, refs: 291, region: 0 },
  });
  const text = verdict.lines.join("\n");
  assert.ok(!/no unmerged branch is in its region/.test(text),
    "a positive claim about a population of zero is the defect this row exists to remove");
  assert.match(text, /region was NOT examined/, "and the reader is told which half did not answer");
  assert.match(text, /0 declared region entr\(ies\)/, "with the count that says so");
});

test("#1054: a Region of only directories is not CANNOT_ASK -- three entries and 291 refs is a real search", () => {
  const verdict = startability({
    row: 907, subjectsMissing: [], heldRegions: [], state: "OPEN",
    examined: { paths: 0, symbols: 0, prose: 0, refs: 291, region: 3 },
  });
  assert.equal(verdict.code, 0, "the region population counts as something examined");
  assert.match(verdict.lines.join("\n"), /3 declared region entr\(ies\)/);
});

test("#1054: the verdict NAMES the rule it did not run -- B4 lives on the claim path", () => {
  const verdict = startability({
    row: 189, subjectsMissing: [], heldRegions: [], state: "OPEN",
    examined: { paths: 3, symbols: 2, refs: 40, region: 2 },
  });
  assert.match(verdict.lines.join("\n"), /It does NOT run B4/,
    "a pre-check that answers in the deciding rule's vocabulary must say which rule it skipped");
  assert.match(verdict.lines.join("\n"), /run through\s+.*`row-claim`, not this script directly/s,
    "and must send the reader to the command that runs both halves");
});

test("#1054: an OPEN pull request in the region is not 'a merge cost' -- claim WILL refuse", () => {
  const contested = startability({
    row: 907, subjectsMissing: [], state: "OPEN",
    heldRegions: [{ path: "packages/lab/src/packaging/", refs: ["origin/agent/x (PR #1052 OPEN)"],
      openPrs: ["origin/agent/x"] }],
    examined: { paths: 0, symbols: 1, refs: 291, region: 3 },
  });
  const text = contested.lines.join("\n");
  assert.match(text, /EXPECT `row-claim claim` TO REFUSE THIS/);
  assert.match(text, /PREDICTED here from the OPEN PR above, and RUN by `row-claim check`/,
    "a prediction that does not say it is one reads as the verdict");
  assert.ok(!/merge cost, not a blocker/.test(text),
    "telling a reader it is only a merge cost sends them to a refusal they were assured would not happen");
  assert.match(text, /Narrowing the Region to route around it is not a remedy/);

  const dead = startability({
    row: 907, subjectsMissing: [], state: "OPEN",
    heldRegions: [{ path: "docs/", refs: ["origin/agent/y (PR #181 CLOSED)"], openPrs: [] }],
    examined: { paths: 0, symbols: 1, refs: 291, region: 3 },
  });
  assert.match(dead.lines.join("\n"), /merge cost, not a blocker/,
    "and a dead branch genuinely IS only a merge cost -- the distinction is the point");
});

test("#1054: every OPEN pull request is named, the rest are counted -- and the count is stated, not cut", () => {
  const summary = heldRefsSummary([
    { ref: "origin/a", state: "PR #1052 OPEN" },
    { ref: "origin/b", state: "no PR" },
    { ref: "origin/c", state: "PR #181 CLOSED" },
    { ref: "origin/d", state: "PR #172 CLOSED" },
  ]);
  assert.match(summary.join(" "), /origin\/a \(PR #1052 OPEN\)/, "the one B4 acts on is named");
  assert.ok(!/origin\/c/.test(summary.join(" ")), "a closed PR is a number, not a line");
  assert.match(summary.join(" "), /3 branch\(es\) \(1 with no PR, 2 whose PR is CLOSED\)/,
    "the count and the states are stated -- a list cut to fit reads as a complete list");
  assert.deepEqual(heldRefsSummary([{ ref: "origin/z", state: "no PR" }]),
    ["1 branch(es) (1 with no PR) -- a merge cost, nobody to wait for"],
    "and with no OPEN holder there is no dangling 'and N more' after a list that was never printed");
});

test("#1064: the ref floor SKIPS where the checkout cannot hold a population, and HOLDS where it can", () => {
  assert.equal(refPopulationVerdict({ available: 0, examined: 0 }), "skip",
    "no remote-tracking branch besides main: a zero is explained by the checkout, not by the code");
  assert.equal(refPopulationVerdict({ available: 0, examined: undefined }), "skip",
    "and an absent count is the same situation, not a worse one");
  assert.equal(refPopulationVerdict({ available: 290, examined: 290 }), "held",
    "a checkout with branches, and a search that read them");
  assert.equal(refPopulationVerdict({ available: 290, examined: 0 }), "vacuous",
    "#772's case, which must still fail: `const refs = []` keeps the spelling and loses the population");
  assert.equal(refPopulationVerdict({ available: 290, examined: undefined }), "vacuous",
    "and a count that is not reported at all is not a pass");
});

test("#1064: the floor is the ONLY conditional part -- the row's own subject still runs without refs", () => {
  if (skipsWithoutOriginMain()) return;
  const body = readFileSync(
    fileURLToPath(new URL("./fixtures/issue-687-body.txt", import.meta.url)), "utf8");
  const result = subjectAndRegionFacts(body, { state: () => "no PR" });
  assert.equal(refPopulationVerdict({ available: 0, examined: result.examined.refs }), "skip",
    "the floor is skipped in a CI-shaped checkout");
  assert.ok(!result.subjectsMissing.map((s) => s.name).includes("environmentKey"),
    "and the subject assertion still runs and still holds -- losing it to an environment check would be "
    + "the cure killing the patient");
});


test("#1064: the two impure halves are driven too -- the seam is not the call site", () => {
  const said: string[] = [];
  assert.equal(refFloorSkipped(0, { warn: (m: string) => said.push(m) }), true);
  assert.equal(said.length, 1, "and it SAYS so -- a silent skip reads as 'not applicable'");
  assert.match(said[0], /SKIPPED, ref-population floor only/);
  assert.match(said[0], /The rest of this test still ran/,
    "the message must scope itself, or a reader takes the whole test as skipped");

  said.length = 0;
  assert.equal(refFloorSkipped(290, { warn: (m: string) => said.push(m) }), false,
    "with a population available the floor is REACHED -- an unconditional skip is the mutation this catches");
  assert.deepEqual(said, [], "and nothing is announced when nothing was skipped");

  const refs = ["  origin/HEAD -> origin/main", "  origin/main", "  origin/agent/x", "  origin/agent/y", ""];
  assert.equal(remoteRefsBesidesMain({ run: () => refs.join("\n") }), 2,
    "main, HEAD and the blank line are excluded and the two branches counted -- an environment read that "
    + "always answers zero makes the skip permanent and nothing else here would notice");
  assert.equal(remoteRefsBesidesMain({ run: () => "  origin/HEAD -> origin/main\n  origin/main\n" }), 0,
    "and a CI-shaped checkout -- the base ref and nothing else -- is zero");
});


test("#1064: the environment read takes a DIFFERENT ROUTE, held by the route's own signature", () => {
  const listing = defaultRemoteBranchListing();
  const lines = listing.split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) {
    console.error("SKIPPED, route signature only (this checkout lists no remote branches at all): the "
      + "signature cannot be read from an empty listing. The rest of this test still ran.");
    return;
  }
  assert.ok(lines.every((line) => /^\s/.test(line)),
    "every line of `git branch -r` is indented. A flush-left listing means this is `for-each-ref` again -- "
    + "the subject's own command, which makes the skip circular: a defect in `unmergedRefs` would make "
    + `both see zero and the floor would skip saying the checkout cannot hold a population. First line: ${JSON.stringify(lines[0])}`);
});

const DECLARATION = "Its deliverable is not a commit: a host action. Nothing in this tree changes.";
const regionBody = (region: string | null) => (region === null
  ? "## What it is\nx\n\n## Acceptance\nn/a\n"
  : `## What it is\nx\n\n## Region\n${region}\n\n## Acceptance\nn/a\n`);
const verdictText = (body: string) => {
  const facts = subjectAndRegionFacts(body, { run: () => "", refs: () => [], state: () => "no PR" });
  return startability({ row: 2177, ...facts, state: "OPEN" }).lines.join("\n");
};

test("#2177: a Region that DECLARES no commit gets no 'not asked' note, and a sentence naming the declaration", () => {
  const text = verdictText(regionBody(DECLARATION));
  assert.ok(!/not asked/.test(text), "a declared row must not be told to read its region as 'not asked'");
  assert.ok(!/Check the section names files/.test(text), "nor to add paths it has declared it does not have");
  assert.match(text, /declares `its deliverable is not a commit`/, "the sentence names the declaration");
  assert.match(text, /STARTABLE/, "and it is not CANNOT_ASK: the row said it has nothing to examine");
  assert.ok(!/region was NOT examined/.test(text), "'not examined' would say the opposite of what it declared");
});

test("#2177 CONTROL: an empty Region that declares NOTHING keeps the existing note, unchanged", () => {
  const text = verdictText(regionBody("The corpus backup destination, on the lab.\n\n`someSymbolName`"));
  assert.match(text, /yielded NO path this could read/);
  assert.match(text, /read the region line as "not asked" rather than as "clear"/);
  assert.ok(!/declares `its deliverable is not a commit`/.test(text));
});

test("#2177: no Region section at all keeps its own third sentence", () => {
  const text = verdictText(regionBody(null).replace("x\n", "x `someSymbolName`\n"));
  assert.match(text, /declares no `## Region` section, so the region half asked nothing/);
  assert.ok(!/yielded NO path/.test(text) && !/declares `its deliverable is not a commit`/.test(text),
    "collapsing 'declared none', 'declared nothing readable' and 'no section' is the defect one level up");
});

test("#2177: the declaration is read by the SHARED extractor -- inline form yes, past a `###` sub-heading no", () => {
  assert.match(verdictText("## What it is\nx\n\n**Region:** its deliverable is not a commit.\n\n## Acceptance\nn/a\n"),
    /declares `its deliverable is not a commit`/, "the inline `Region:` form declares");
  const past = "## What it is\nx\n\n## Region\nThe destination.\n\n### Why\nIts deliverable is not a commit.\n\n"
    + "## Acceptance\nn/a\n";
  assert.equal(declaresNoCommit(past), false, "a `###` sub-heading ends the section, so this is not declared");
  assert.match(verdictText(`${past}\`someSymbolName\``), /yielded NO path this could read/, "and the claimer still warns about it");
});

test("#2177: a declared row with no symbol and no path is STARTABLE, not 'gives this nothing to examine'", () => {
  const verdict = startability({ row: 2173, subjectsMissing: [], heldRegions: [], state: "OPEN",
    examined: { paths: 0, symbols: 0, prose: 0, refs: 12, region: 0, declaredNoCommit: true } });
  assert.equal(verdict.code, 0);
  const undeclared = startability({ row: 2173, subjectsMissing: [], heldRegions: [], state: "OPEN",
    examined: { paths: 0, symbols: 0, prose: 0, refs: 12, region: 0 } });
  assert.notEqual(undeclared.code, 0, "control: the same counts WITHOUT the declaration still cannot say");
});
