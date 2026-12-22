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
// no-token: none -- nothing here reaches `gh`: `row-reachability.ts` asks the code host's rows for the issue fetch (A11-160), a path none of these tests take, and every one of them drives git against a real local tree or hands
// `startability` a facts object built here. The reads that module makes of GitHub (the pull request listing and the row's fields) are the plugin's to test (`plugins/github/rows/misc-rows.test.ts`).
import { test } from "node:test";
import { testEach } from "../lib/test-each.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  startability, subjectAndRegionFacts, symbolOnMain, refsCarryingSymbol,
} from "../row-reachability.ts";
import { declaredRegionFiles } from "../region-paths.ts";
import { rmSync, existsSync } from "node:fs";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { ABSENT_FIXTURE_SYMBOLS } from "@hey-proxie/toolchain/lib/fixture-symbols";
import {
  GH_MARKER, branchTouching, clear, commitFileIn, pathWithRecordingGh, refFloorSkipped,
  refPopulationVerdict, remoteRefsBesidesMain, skipsWithoutOriginMain, syntheticRepo,
} from "./row-reachability.test.support.ts";

test("a held region is reported but does NOT block — it is a merge cost, not a blocker", () => {
  // The half that stops this being deleted: a check that reports every row blocked is one nobody reads.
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
  // `unmergedRefs()` reads what this checkout has FETCHED, not what the remote holds. A fresh clone
  // searches nothing, every symbol comes back carried by nobody, and the verdict is STARTABLE -- from an
  // EMPTY POPULATION rather than from a search. worker-judge's finding on #1023: the empty list, not the
  // 128, is what actually produced the symptom this row was filed for, and nothing counted it.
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
  // A row with no Region and no backticked identifier gives this nothing to work on. Reporting STARTABLE
  // would be a check reporting success having examined nothing, which is what the whole row is about.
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

/**
 * THE FIFTH STATE: the blocking ref's PR is CLOSED, so nobody is coming (#177, found by `dispatcher`).
 *
 * Measured 2026-09-07. #171's subject lives on `agent/identify-input-purpose-79`, whose PR **#89 is
 * CLOSED** — the work moved and that branch will never merge. #186's lives on `pm/reported-directory-159`,
 * whose **PR #172 is OPEN**. Before this the two printed identically, and they are not the same
 * situation: *wait for it* and *nobody is building this* are different instructions, and a reader
 * following the first onto a closed PR learns nothing about what replaced it.
 *
 * The verdict deliberately does not DECIDE between them — a row blocked behind an abandoned branch is
 * arguably not blocked at all, and that is a call for a person. It reports the state and stops.
 */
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

/**
 * THE SIXTH STATE: a row blocked by another ROW, which neither regions nor symbols can express.
 *
 * `dispatcher` ran the merged tool across the backlog and found #77 reported STARTABLE while its own
 * title reads *"blocked behind #35's schema migration"* and #35 is open. The tool was correct about what
 * it examined — the region is clear and the symbols are on `main` — and a reader takes STARTABLE as
 * *nothing blocks this*. That is #187's fourth shape, in the tool built to compute reachability.
 *
 * IT READS THE LABEL, NOT THE PROSE. Parsing a title for a blocker is the coarse inference this tool
 * refuses everywhere else; the `blocked` label is the same authoritative record `row-claim` already
 * trusts for `in-progress`, so reading it is not a guess. And the STARTABLE sentence now states its own
 * limit, because a verdict that cannot say what it did not check is the defect the census catalogues.
 */
test("the `blocked` label is read, and STARTABLE says what it did not check", () => {
  const blocked = startability({ ...clear, row: 77, blockedLabel: true });
  assert.equal(blocked.code, 1, "a row somebody has recorded as blocked must not read as startable");
  assert.match(blocked.lines.join("\n"), /CARRIES THE `blocked` LABEL/);

  const startable = startability(clear);
  assert.equal(startable.code, 0);
  assert.match(startable.lines.join("\n"), /never "nothing blocks this"/,
    "STARTABLE must name its own limit, or it is read as a wider claim than it makes");
});

/**
 * A CLOSED ROW GETS NO VERDICT AT ALL — not a verdict with a caveat (#218).
 *
 * Measured 2026-09-07: #83 read `STARTABLE: no unmerged branch is in its region`, and **both sentences
 * were true** — nothing held the region and every symbol was on `main`, BECAUSE the work was done and
 * merged twenty-five minutes earlier. `dispatcher` briefed a worker on that reading; it cost nothing only
 * because that worker checked GitHub themselves before starting.
 *
 * This is #208's limit reached one field earlier than the limit it states. STARTABLE was documented as
 * *"nothing I can see"* — and what it could not see here was not a subtle dependency. **It was the
 * issue's own `state`, already in the query being made for the labels.**
 *
 * IT RETURNS EARLY RATHER THAN APPENDING A NOTE, because a green light with a caveat beside it is still
 * a green light, and the role file's target for units dispatched at closed rows is zero.
 */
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
  // This check is consulted before every dispatch. A version that refuses more things gets distrusted,
  // and then it is not consulted at all.
  const open = startability({ ...clear, state: "OPEN" });
  const stateless = startability(clear);
  assert.equal(open.code, 0);
  assert.deepEqual(open.lines, stateless.lines,
    "adding the state check must not change what an open row prints");
});

/**
 * THE REGION HALF SAYS AS MUCH ABOUT A BRANCH AS THE SUBJECT HALF DOES.
 *
 * #208 taught the SUBJECT half to report a blocking ref's PR state — `(PR #89 CLOSED)` means nobody is
 * coming, `(PR #172 OPEN)` means wait. **The region half never got it**, so one tool said two different
 * amounts about the same branch, and an undecorated `REGION HELD` reads as *"wait for that to land"*
 * even when the branch is dead. Found by `dispatcher` using the tool four minutes after #221 merged:
 * `REGION HELD … origin/agent/identify-input-purpose-79`, whose PR #89 is closed and whose work moved
 * wholesale to another row.
 *
 * `(no PR)` is a THIRD message and deliberately not folded into the other two: a branch nobody has
 * proposed is not abandoned, it is plausibly somebody's live work, and it is the one case where "wait"
 * may genuinely be right.
 */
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

/**
 * "NAMED NOTHING" AND "NAMED PROSE" ARE TWO DIFFERENT SENTENCES (#228).
 *
 * The `.md` filter is correct: there is no symbol to verify in a README, and pretending to check one
 * would be worse than saying nothing. But dropping prose paths SILENTLY made the verdict tell a docs row
 * it *"names no source path"* — when it named one, `packages/cli/README.md`, in a Region field that was
 * filled in correctly. That sends its author to fix something that is not broken.
 *
 * This is the third time tonight this tool's WALK was right and its SENTENCE was wider: #218 said
 * STARTABLE for a closed row, #227 said a branch held a region without saying whether it would ever land,
 * and this. All three are the census's own fourth shape, in the tool its author wrote.
 */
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

test("#719 REGRESSION: #687's real body, whose Region misses environmentKey's actual file", () => {
  if (skipsWithoutOriginMain()) return;
  const body = readFileSync(
    fileURLToPath(new URL("./fixtures/issue-687-body.txt", import.meta.url)), "utf8");
  // #1566: the PR state is a STUB. This walks the checkout's real refs, and any unmerged branch holding one of
  // #687's Region files (#1513's did) otherwise sends the walk to a live `gh pr list` per held branch.
  const result = subjectAndRegionFacts(body, { state: () => "no PR" });
  assert.ok(result.examined.symbols > 0, "the fixture must actually name a symbol, or this proves nothing");
  // #772: AND THE REF POPULATION, for the same reason one line up. `refs: refs.length` being spelled in the
  // source is not the same as `unmergedRefs()` being what fills it -- `const refs = []` keeps the spelling,
  // keeps the count, and reports zero for every row for ever, with the NOTE printing each time.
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

test("#1566: BOTH halves ask the injected PR state, and `gh` is spawned only when none is injected -- in ANY checkout", () => {
  // #1566's first version walked THIS checkout's refs and began with `skipsWithoutOriginMain()`, so in a checkout
  // with no `origin/main` it returned before building anything: ceo's spot-check on #1576 mutated both seams in a
  // fresh shallow clone and read 34/0, with 2 refused `gh` calls at the held-region seam. So the fixture is a
  // SYNTHETIC repository with its own `origin/main`, every git read goes through its `run`, and the assertion is on
  // the SPAWN itself, with a control proving the recorder sees one.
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

    // THE RECORDER'S POSITIVE CONTROL: walked with NO state injected, the module's own lookup spawns `gh`. Without
    // this, a recorder that never fires (a PATH the spawn does not read) would make the zero below mean nothing.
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

    // THE SUBJECT HALF READS THIS REPOSITORY'S MAIN, not the checkout's: once the subject lands on the synthetic
    // `origin/main` it is no longer missing. A walk that asked the checkout's `origin/main` instead (where the
    // registry symbol is absent too) would still name the carrier here -- the case the census above cannot see.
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

/**
 * THE FALSE POSITIVE HALF: a branch was named a "carrier" of a missing symbol only because it touched a
 * Region file whose TEXT happened to contain the string — the row's own issue calls this out as a red
 * herring, since nothing about that branch is where the symbol actually lives.
 *
 * `refsCarryingSymbol` no longer takes a path at all (compare its signature to the old `refsCarrying`) —
 * it searches a ref's WHOLE TREE, so there is no Region file left to accidentally match against. Proven
 * with a REAL local ref rather than a mock: the fix IS the `git grep` invocation, and faking git would
 * test nothing. The ref lives under a disposable namespace, created and deleted in the same test — the
 * same convention `git-fixture-cache.mjs` (#660) uses for its own temporary refs — so nothing is left in
 * the shared object database this worktree's `.git` carries.
 */
/**
 * #770 REGRESSION: THIS TEST WAS ITS OWN COUNTEREXAMPLE. `symbolOnMain` asks `git grep` of `origin/main`'s
 * WHOLE TREE -- and once this test file itself is merged, its own literal fixture-symbol string is PART
 * of that tree, in this very file. The PR job's `origin/main` is the OLD one (this branch has not landed
 * yet), so a "guaranteed absent" assertion passed there -- and failed on `trunk-guard`, which runs AFTER
 * the merge, against the NEW `origin/main` that now contains this file. Same class of bug as #621's
 * self-reference guard in `acceptance-commands.ts` (a check walking its own describing code), one file
 * over. `git grep` is comment-blind, unlike that file's `stripComments`-protected walk -- so even a
 * comment quoting the fixture symbol verbatim would self-match; this doc comment deliberately never
 * spells it out. Fixed the identical way `fingerprint()` fixes it there: concatenated below so the
 * literal substring never appears contiguously anywhere in this file, prose included.
 */
/**
 * #1038: THE SYMBOLS MOVED TO `scripts/fixture-symbols.mjs`, AND THE COMMENT ABOVE IS WHY THEY HAD TO.
 *
 * That doc comment named this exact trap, for the #719 fixture, eight lines above a control that then
 * walked into it — and main went red for 0.38 hours on this file's own merge. **A comment is not a
 * guard.** The registry is now data in one module, and `fixture-absence-guard.test.ts` asserts every entry
 * is absent from the TRACKED WORKING TREE — the tree that contains the file under review, which
 * `origin/main` at review time structurally cannot be.
 */

test("#719: a branch is a named carrier only when it actually contains the symbol, anywhere in its tree", () => {
  if (skipsWithoutOriginMain()) return;
  const env = sandboxGitEnv();
  const FIXTURE_SYMBOL =
    ABSENT_FIXTURE_SYMBOLS["row-reachability.test.ts #719: the carrier fixture's symbol"];
  const REF = "refs/remotes/origin/row-reachability-fixture-719";
  const tmpIndex = execFileSync("mktemp", { encoding: "utf8" }).trim();
  try {
    // Not on `main`, guaranteed -- a name this specific occurs nowhere in real history.
    assert.equal(symbolOnMain(FIXTURE_SYMBOL), false);

    // A commit adding ONE new file, at a path this fixture never claims as a Region -- so a carrier found
    // here can only come from the whole-tree search this fix adds. The OLD, Region-scoped check would have
    // found nothing here even though the branch genuinely carries the symbol.
    const indexEnv = { ...env, GIT_INDEX_FILE: tmpIndex };
    execFileSync("git", ["read-tree", "origin/main"], { encoding: "utf8", env: indexEnv });
    const blob = execFileSync("git", ["hash-object", "-w", "--stdin"],
      { encoding: "utf8", env, input: `export const ${FIXTURE_SYMBOL} = true;\n` }).trim();
    execFileSync("git", ["update-index", "--add", "--cacheinfo", "100644", blob,
      "zz-row-reachability-fixture-719.mjs"], { encoding: "utf8", env: indexEnv });
    const tree = execFileSync("git", ["write-tree"], { encoding: "utf8", env: indexEnv }).trim();
    // `-c user.name=`/`-c user.email=` -- PER-INVOCATION, never touching the real repo's config. A CI
    // runner has no global git identity configured (only this machine does), and `commit-tree` refuses
    // to make a commit object without one -- measured live: this exact test failed in CI with "Author
    // identity unknown" while passing locally, the same class of environment-dependent gap this session's
    // own `runInSyntheticRepo` (pre-push-resolve-toward-main.test.ts) already works around.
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
    catch { /* never created -- nothing to remove */ }
    try { execFileSync("rm", ["-f", tmpIndex]); } catch { /* already gone */ }
  }
});

// #1054: THE CONTENTION HALF READS THE DECLARED REGION, AND A DIRECTORY PREFIX IS SEARCHED
//
// Measured on #907 at 2026-09-12T05:40Z, through these exact functions, from the row's real body:
//
//   examined: {"paths":0,"symbols":1,"prose":1,"refs":291}   heldRegions: 0
//   "#907 is STARTABLE: ... no unmerged branch is in its region (0 path(s), ...)"
//
// #907's Region is `CLAUDE.md`, `docs/` and `packages/lab/src/packaging/`. `regionPathsFromBody` -- the
// whole-body prose scan this file used for BOTH halves -- returned `["docs/backlog.md"]`, a path from the
// row's PROSE, which the `.md` filter then moved to `prose`. So `paths` was empty, the walk ran over
// nothing, and the verdict stated a positive fact about a population of zero. `row-claim claim` refused
// the same row for overlapping an OPEN PR in `packages/lab/src/packaging/`.
//
// TWO SEPARATE DEFECTS, AND ONLY ONE IS THE EXTRACTOR. The other is that `examinedNothing`'s guard was a
// DISJUNCTION across two populations: one backticked symbol certified a region nothing had read. A guard
// whose whole header says "STARTABLE having examined nothing is the defect this repo records most"
// cannot be satisfied by a different population being non-empty.

