/**
 * Split out of `src/packaging/row-reachability.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  startability, subjectAndRegionFacts, refsCarryingSymbol, proveOriginMainReadable, onMain,
  heldRefsSummary,
} from "../row-reachability.ts";
import { declaredRegionFiles, declaresNoCommit, regionPathsFromBody } from "../region-paths.ts";
import { ABSENT_FIXTURE_SYMBOLS } from "@hey-proxie/toolchain/lib/fixture-symbols";

import {
  DECLARATION, REGION_IS_A_DIRECTORY, branchTouching, defaultRemoteBranchListing,
  refFloorSkipped, refPopulationVerdict, regionBody, remoteRefsBesidesMain,
  skipsWithoutOriginMain, syntheticRepo, verdictText,
} from "./row-reachability.test.support.ts";

/**
 * #772: "NO MATCH" AND "COULD NOT READ THIS REF" ARE NOT THE SAME ANSWER.
 *
 * `refsCarryingSymbol` caught every `git grep` failure and treated it as "this ref does not carry it" —
 * the old comment said so outright: *"either way, it does not carry it"*. In a checkout with no remote
 * branches fetched, every ref is unreadable, so every symbol reads as carried by nothing, `subjectsMissing`
 * comes back empty and the row reports STARTABLE. **A clean answer from a question never asked**, which is
 * the direction that looks like success.
 *
 * `symbolOnMain` — thirty lines above it in the same file — already draws the line: exit 1 is git grep's
 * own "no match", a real no; anything else (128 for an unreadable revision) must reach `main()`'s
 * CANNOT_ASK path. The rule was stated once and not followed by its neighbour.
 */
test("#772: an UNREADABLE ref throws rather than reporting the symbol absent", () => {
  // Concatenated: a literal here would put the symbol in this file's own tree, and a later assertion that
  // it is absent from `origin/main` would then fail once this test merges — #770's own regression, which
  // this file already carries a doc comment about.
  const symbol = `refsCarry${"ingSymbol"}`;
  assert.throws(() => refsCarryingSymbol(symbol, ["origin/this-ref-does-not-exist"]),
    (error: unknown) => (error as { status?: number }).status !== 1,
    "a ref git cannot read must not be silently reported as not carrying the symbol -- with no remote "
    + "branches fetched, that reads every row as STARTABLE");
});

test("#772 CONTROL: a real ref that genuinely lacks the symbol is still a plain, quiet no",
  () => {
  if (skipsWithoutOriginMain()) return;
  // The other direction, and the one a fix aimed only at the throw would break: exit 1 is a real answer.
  // CONCATENATED for the reason the doc comment above `fixtureSymbolName` gives, which this test did not
  // take and #1023's merge then proved: written whole, the literal was guaranteed absent from
  // `origin/main` only until this very file merged INTO `origin/main`, at which point `refsCarryingSymbol`
  // correctly found it here and the control failed. The function was right; the fixture named itself.
  // #1038: FROM THE REGISTRY, so the guard that checks the working tree has this claim in its population.
  // Assembled here it would be invisible to it, which is how this assertion came to be checked only
  // against a tree that could not disagree with it.
  const absentEverywhere =
    ABSENT_FIXTURE_SYMBOLS["row-reachability.test.ts #772 CONTROL: the symbol no tree holds"];
  assert.deepEqual(refsCarryingSymbol(absentEverywhere, ["origin/main"]), [],
    "git grep's exit 1 is a genuine 'not present', and must stay a quiet empty result");
});

test("#772: `onMain` THROWS when `origin/main` cannot be read -- it never reports the path absent", () => {
  // THE CALL SITE, not the function. Driving `proveOriginMainReadable` holds the function and misses the
  // call being DELETED from `onMain`; asserting the call on the source holds the call and misses a
  // swallowed failure inside. worker-judge: neither half alone holds it, and the failure is identical
  // either way -- one line gone, every declared path reads as absent, nothing goes red.
  const throwing = () => { throw new Error("fatal: bad revision"); };
  assert.throws(() => onMain("packages/lab/src/dataset-paths.mjs", { run: throwing }), /bad revision/,
    "an unreadable origin/main must reach main()'s CANNOT_ASK path, never `return false` -- `cat-file -e` "
    + "gives 128 for a missing PATH and a missing REVISION alike, so `false` here would report the whole "
    + "Region unlanded");
});

test("#772: proving `origin/main` is DRIVEN -- a `rev-parse` that fails must reach CANNOT_ASK", () => {
  // The stub is the whole fixture, and it is here because the alternative -- a checkout with no
  // `origin/main` inside one that has it -- is a sandbox this test does not need. `cat-file -e` returns
  // 128 for a missing PATH and 128 for a missing REVISION alike, so without proving the revision first
  // every declared path reads as absent and the row reports its whole Region unlanded.
  //
  // Driven rather than asserted on the source: a text check catches the call being DELETED and misses a
  // swallowing `try` inside it -- still called, still named, unable to fail. worker-judge's finding, and
  // it is the proof that proves nothing.
  assert.throws(() => proveOriginMainReadable({ run: () => { throw new Error("fatal: bad revision"); } }),
    /bad revision/, "an unreadable origin/main must throw out to main()'s CANNOT_ASK path");
  assert.doesNotThrow(() => proveOriginMainReadable({ run: () => "abc123" }),
    "and a readable one must not -- the guard is a refusal, not a wall");
});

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
  // Without this the test above is satisfied by a walk that reports every prefix held, which is the
  // "eighty-five branches" report this file's own header records as the answer nobody reads.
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
  // The drift itself, asserted directly rather than through a verdict string. `regionPathsFromBody` is
  // still right for the SUBJECT half -- #719 searches a symbol tree-wide on purpose -- so this pins the
  // SPLIT, not a replacement.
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
  // #907's `docs/backlog.md` is the live example: named in a sentence about what a guard checks, never
  // declared. A row that cites somebody else's file as an example does not hold it.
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
  // #907's exact shape: paths 0, symbols 1, region 0. The old guard returned early on `symbols > 0` and
  // the verdict then stated "no unmerged branch is in its region" over an empty set.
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
  // #1063 CHANGED THIS ASSERTION RATHER THAN DELETING IT, and that is deliberate. `row-claim check` now
  // RUNS B4 and prints its refusal beside this verdict, so the old sentence -- "IT DOES NOT RUN B4 ...
  // row-claim claim does" -- became false about the command a reader actually runs. **A test that goes
  // red when the fact changes is the whole point of having written it**; deleting it as "no longer true"
  // is the failure mode. It now holds the sentence that IS true: this script alone is half the check.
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
  // #1063: the prediction stays and now says it IS one. `row-claim check` runs B4 and prints its own
  // refusal below this block, so a reader running the wrapper gets the rule; a reader running this script
  // directly gets only the inference, and must be told which they have.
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
  // Driven over injected counts, both directions, because a skip proved only by running somewhere that
  // happens to lack refs is a skip proved to be quiet. CI is the "skip" row; this checkout is "held".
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
  // The cure must not kill the patient. #719's finding is that `environmentKey` is reported missing; that
  // assertion does not depend on the ref population and must not become conditional on it. Asserted on the
  // real body, with the ref question answered as CI answers it.
  if (skipsWithoutOriginMain()) return;
  const body = readFileSync(
    fileURLToPath(new URL("./fixtures/issue-687-body.txt", import.meta.url)), "utf8");
  // #1566: a stub PR state, as in #719's test above -- this walk reads the real refs, and a branch holding one of
  // #687's Region files (#1438's held conformance.ts on 2026-09-14) otherwise sends it to a live `gh pr list`.
  const result = subjectAndRegionFacts(body, { state: () => "no PR" });
  assert.equal(refPopulationVerdict({ available: 0, examined: result.examined.refs }), "skip",
    "the floor is skipped in a CI-shaped checkout");
  assert.ok(!result.subjectsMissing.map((s) => s.name).includes("environmentKey"),
    "and the subject assertion still runs and still holds -- losing it to an environment check would be "
    + "the cure killing the patient");
});

test("#1064: the two impure halves are driven too -- the seam is not the call site", () => {
  // Mutation found this gap and reading did not: `refPopulationVerdict` was covered while the two helpers
  // that decide whether it is CONSULTED were not. `refFloorSkipped` returning true unconditionally, and
  // `remoteRefsBesidesMain` returning 0 unconditionally, were both **0 red** -- the skip would have been
  // permanent and every assertion here would still have passed.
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

  // THE FIXTURE IS `git branch -r`'s REAL OUTPUT, indentation and symref arrow included. It used to be
  // `for-each-ref`'s shape, and after the route changed a fixture in the old shape would have tested a
  // format the command no longer produces -- passing while proving nothing about the command it stands in
  // for.
  const refs = ["  origin/HEAD -> origin/main", "  origin/main", "  origin/agent/x", "  origin/agent/y", ""];
  assert.equal(remoteRefsBesidesMain({ run: () => refs.join("\n") }), 2,
    "main, HEAD and the blank line are excluded and the two branches counted -- an environment read that "
    + "always answers zero makes the skip permanent and nothing else here would notice");
  assert.equal(remoteRefsBesidesMain({ run: () => "  origin/HEAD -> origin/main\n  origin/main\n" }), 0,
    "and a CI-shaped checkout -- the base ref and nothing else -- is zero");
});

test("#1064: the environment read takes a DIFFERENT ROUTE, held by the route's own signature", () => {
  // Mutation found this unheld: switching `defaultRemoteBranchListing` back to the subject's own
  // `for-each-ref --format=%(refname:short) refs/remotes/origin` was **0 red**. The fix for the
  // circularity was real and nothing stopped anyone undoing it -- which is this row's shape, inside the
  // fix for this row.
  //
  // HELD BY SIGNATURE RATHER THAN BY ARGV, and rather than by comparing the two counts. Comparing them
  // would assert they DISAGREE (313 against 302 here, because `branch -r` renders the HEAD symref as a
  // line) -- true in a developer checkout and false in CI, where both routes see only the base ref and
  // agree at zero. A test that passes here and fails there is worse than no test.
  //
  // `git branch -r` INDENTS every line; `for-each-ref --format=%(refname:short)` never does. So a
  // non-empty listing whose lines all start flush-left is the subject's command wearing the guard's name.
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

test("#2177: a Region that DECLARES no commit gets no 'not asked' note, and a sentence naming the declaration", () => {
  const text = verdictText(regionBody(DECLARATION));
  assert.ok(!/not asked/.test(text), "a declared row must not be told to read its region as 'not asked'");
  assert.ok(!/Check the section names files/.test(text), "nor to add paths it has declared it does not have");
  assert.match(text, /declares `its deliverable is not a commit`/, "the sentence names the declaration");
  assert.match(text, /STARTABLE/, "and it is not CANNOT_ASK: the row said it has nothing to examine");
  assert.ok(!/region was NOT examined/.test(text), "'not examined' would say the opposite of what it declared");
});

test("#2177 CONTROL: an empty Region that declares NOTHING keeps the existing note, unchanged", () => {
  // The two rows differ only by the declared sentence, so a fix that silenced the note for EVERY empty
  // region fails here rather than in the bullet above.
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
