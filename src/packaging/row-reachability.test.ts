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
 * is unstartable anyway because `directoryOnOriginMain` — the function it is entirely about — exists on one
 * unmerged branch and nowhere else. A region check alone scores that CLEAR.
 *
 * Driven against the pure verdict: the states worth testing are combinations of lookup results, and
 * arranging them against real refs would mean creating branches at the moment the test runs.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- nothing here reaches `gh`: `row-reachability.ts` asks the code host's rows for the issue fetch (A11-160), a path none of these tests take, and every one of them drives git against a real local tree or hands `startability` a facts object built here. The reads that module makes of GitHub (the pull request listing and the row's fields) are the plugin's to test (`plugins/github/rows/misc-rows.test.ts`).
import { test } from "node:test";
import { testEach } from "../lib/test-each.ts";
import assert from "node:assert/strict";
import type { UnaskedLookup } from "./row-reachability.types.ts";
import { startability, subjectAndRegionFacts, heldRefsSummary } from "../row-reachability.ts";
import { declaresNoCommit } from "../specs/region-paths.ts";
export { remoteRefsBesidesMain, defaultRemoteBranchListing, refPopulationVerdict, refFloorSkipped } from "./row-reachability/ref-floor.ts";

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

function assertLookupCannotSay(broken: UnaskedLookup): void {
  const verdict = startability({ ...clear, ...broken });
  assert.equal(verdict.code, 2, "null is 'I could not ask', never 'there is nothing there'");
  assert.match(verdict.lines.join("\n"), /CANNOT SAY/);
}

test("a failed lookup is inconclusive, and must never read as startable", () => {
  for (const broken of [{ subjectsMissing: null }, { heldRegions: null }]) {
    assertLookupCannotSay(broken);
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
