/**
 * The import closure reaches `gh` through `lookups.ts`, but every function driven here is pure or takes its `run` injected, so no test may let a real spawn happen.
 * The Region reading and the directory-prefix rule are asked of the tree's own parser, so new Region grammar reaches this rule without an edit here.
 * The refusal's command must send the sub-issue id typed, because `gh api -f` sends a string and the endpoint answers 422.
 * The refusal names the `Delivers:` line and its condition, because the other two ways out do not fit a row whose commits are already proposed.
 */
/**
 * RULE: DOES THE CLAIMING SESSION ALREADY HOLD A ROW IN BUILD? -- B2, #476, rewritten by #989. See
 * `packages/agent-org/src/row-claim/own-pr-health-rule.ts` for the full account.
 *
 * The predicate it replaces asked whether the session's own PR was OPEN AT ALL, so a PR that was green and
 * waiting only on its reviewer blocked its author from starting anything -- #988 was green from 07:46Z and
 * waited through a twelve-hour restart gap. ceo granted a hand exception three times in one day and then
 * ruled that an engineer does not wait on review: as many PRs in review as it takes, ONE row in build.
 *
 * IN BUILD MEANS A CLAIMED ROW WHOSE OWN DELIVERABLE IS A COMMIT THAT DOES NOT EXIST YET.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { inBuildReason } from "../../row-claim/own-pr-health-rule.ts";
import { lookupOtherHeldIssues, lookupRowShape } from "../../row-claim/own-pr-health-rule/held-row-facts.ts";
import { isInBuild } from "../../row-claim/own-pr-health-rule/in-build.ts";
import { lookupClosingPrHealth } from "../../row-claim/own-pr-health-rule/row-pulls.ts";
import { dependenciesOf, fakeWorld, heldRow, inBuild } from "../row-claim-own-pr-health-rule/own-pr-health-fixture.ts";

afterEach(() => forgetActivation());

test("#989: no rows at all raises nothing -- the common, first-claim case", () => {
  assert.equal(inBuildReason([]), null);
});

test("#989: a row in build refuses, BY NUMBER, and names both ways out", () => {
  const reason = inBuildReason([inBuild]);
  assert.ok(reason);
  assert.match(reason as string, /#989 is IN BUILD/);
  assert.match(reason as string, /Finish it, or `decline` it/,
    "a refusal a reader cannot follow is the shape this repo has paid for most often");
  assert.match(reason as string, /one ROW in build per session/);
});

for (const openPullRequests of [0, 1, 3]) {
  test(`#989: ${openPullRequests} open PR(s) and no row in build -- the claim proceeds`, () => {
    const rows = Array.from({ length: openPullRequests }, (_, i) => (
      { number: 900 + i, declaresPaths: true, subIssues: 0, closingPr: { state: "OPEN" as const } }));
    assert.equal(inBuildReason(rows), null,
      "an open PR means the commit is PROPOSED; waiting on a reviewer is not a build");
  });
}

test("#989: a row whose PR is MERGED while the row is still OPEN is NOT in build", () => {
  assert.equal(inBuildReason([{ ...inBuild, closingPr: { state: "MERGED" } }]), null);
});

test("#989: a row whose PR was CLOSED WITHOUT MERGING IS in build -- the commit still does not exist", () => {
  assert.ok(inBuildReason([{ ...inBuild, closingPr: { state: "CLOSED" } }]));
});

test("#989: a row declaring no Region path is not in build -- its deliverable is not a commit", () => {
  assert.equal(inBuildReason([{ ...inBuild, declaresPaths: false }]), null);
});

test("#989: a PARENT is not in build -- its deliverable is its sub-rows' commits", () => {
  assert.equal(inBuildReason([{ ...inBuild, number: 908, subIssues: 1 }]), null);
});

test("#989: a parent PLUS an in-build sub-row refuses, naming the SUB-ROW", () => {
  const reason = inBuildReason([{ ...inBuild, number: 908, subIssues: 2 }, { ...inBuild, number: 986 }]);
  assert.ok(reason);
  assert.match(reason as string, /#986 is IN BUILD/,
    "the parent must not absorb the blame for the row actually in build");
  assert.doesNotMatch(reason as string, /#908 is IN BUILD/);
});

test("#989 LIMITATION: a parent with no sub-issue LINKS reads as in build, and the refusal says how to fix it", () => {
  const reason = inBuildReason([{ ...inBuild, number: 908, subIssues: 0 }]);
  assert.ok(reason, "the link, not the fact of parenthood, is what this can see");
  assert.match(reason as string, /sub_issues (?:-F|--field) sub_issue_id=/,
    "so the reader is told the one command that lifts it, in the spelling that actually lifts it");
});

test("#989: isInBuild is the whole predicate, and each clause is load-bearing", () => {
  assert.equal(isInBuild(inBuild), true);
  assert.equal(isInBuild({ ...inBuild, closingPr: { state: "OPEN" } }), false);
  assert.equal(isInBuild({ ...inBuild, closingPr: { state: "MERGED" } }), false);
  assert.equal(isInBuild({ ...inBuild, closingPr: { state: "CLOSED" } }), true);
  assert.equal(isInBuild({ ...inBuild, declaresPaths: false }), false);
  assert.equal(isInBuild({ ...inBuild, subIssues: 1 }), false);
});


test("#989: the held population is this session's own rows -- another session's do not count", () => {
  const world = fakeWorld();
  heldRow({ world, session: "worker-judge", number: 908 });
  heldRow({ world, session: "worker-capture", number: 912 });
  world.rows.set(915, fakeRow(world, 915, { labels: ["in-progress"] }));
  assert.deepEqual(lookupOtherHeldIssues("worker-judge", 989, dependenciesOf(world)), [908],
    "another session's row and a row no session holds are in the answer and are not this session's");
});

test("#989: the row being claimed is never checked against itself", () => {
  const world = fakeWorld();
  heldRow({ world, session: "worker-judge", number: 989 });
  heldRow({ world, session: "worker-judge", number: 908 });
  assert.deepEqual(lookupOtherHeldIssues("worker-judge", 989, dependenciesOf(world)), [908]);
});

test("#989: a failed lookup is INCONCLUSIVE -- null, never an empty list read as 'holds nothing'", () => {
  const world = fakeWorld();
  heldRow({ world, session: "worker-judge", number: 908 });
  const dependencies = dependenciesOf(world);
  world.failures.set("readClaimedRows", new Error("gh: network"));
  assert.equal(lookupOtherHeldIssues("worker-judge", 989, dependencies), null);
  world.failures.set("rowShapeFactsOf", new Error("gh: network"));
  assert.equal(lookupRowShape(908, dependencies), null);
  world.failures.set("closingPullsOf", new Error("gh: network"));
  assert.deepEqual(lookupClosingPrHealth(908, dependencies), { unreadable: "the pull requests that close row 908" });
});

test("#989: the Region reading DELEGATES to the tree's own parser -- it is not a second reading", () => {
  const world = fakeWorld();
  const shapeFor = (region: string) => {
    heldRow({ world, session: "worker-judge", number: 989, over: { body: `## Region\n\n${region}\n` } });
    return lookupRowShape(989, dependenciesOf(world));
  };
  assert.equal(shapeFor("```\nscripts/row-claim/own-pr-health-rule.ts\n```")?.declaresPaths, true);
  assert.equal(shapeFor("```\nscripts/git-hooks/pre-push\n```")?.declaresPaths, true, "#999's fenced "
    + "extensionless path -- #911's own Region, which declared nothing before PR #1005 merged");
  assert.equal(shapeFor("packages/control/ansible/")?.declaresPaths, true, "#941's directory item");
  assert.equal(shapeFor("Whatever it needs under `docs/`, and the ruling on the row.")?.declaresPaths, false);
});

test("#989: the parent reading is GitHub's own sub-issue link, counted", () => {
  const world = fakeWorld();
  heldRow({ world, session: "worker-judge", number: 908, over: { body: "## Region\n\n```\neslint.config.js\n```\n" } });
  world.rules.subIssues.set(908, 2);
  assert.equal(lookupRowShape(908, dependenciesOf(world))?.subIssues, 2);
});

test("#1161: the B2 refusal's own command sends a TYPED field, so following it verbatim works", () => {
  const reason = String(inBuildReason([{ ...inBuild, number: 908, subIssues: 0 }]));

  assert.match(reason, /sub_issues (?:-F|--field) sub_issue_id=/,
    "`-f` sends the id as a string and the endpoint refuses it with 422 -- a refusal whose remedy fails is "
    + "worse than one with no remedy, because the reader debugs the remedy instead of doing the work");
  assert.doesNotMatch(reason, /sub_issues (?:-f|--raw-field) sub_issue_id=/,
    "and BOTH spellings of the untyped flag must be gone rather than merely outnumbered -- a message "
    + "carrying one would satisfy the assertion above while still printing a line that returns 422");
});

test("#1161: the assertion is on the FLAG, so it cannot pass on a message that only mentions sub_issues", () => {
  const withTheOldFlag = String(inBuildReason([{ ...inBuild, number: 908, subIssues: 0 }]))
    .replace(/sub_issues \S+ sub_issue_id=/, "sub_issues -f sub_issue_id=");

  assert.doesNotMatch(withTheOldFlag, /sub_issues (?:-F|--field) sub_issue_id=/,
    "the mutation genuinely changes what the first assertion looks at -- without this, a green test above "
    + "proves only that the string contains something, which is what let `-f` through for eight rows");
  assert.match(withTheOldFlag, /sub_issues/,
    "and it is still recognisably the same message, so the mutation changes the MEANING and not the subject");
});

test("#1161: both TYPED spellings pass and both UNTYPED spellings fail, which is the property", () => {
  const message = String(inBuildReason([{ ...inBuild, number: 908, subIssues: 0 }]));
  const spell = (flag: string) => {
    const spelled = message.replace(/sub_issues \S+ sub_issue_id=/, () => `sub_issues ${flag} sub_issue_id=`);
    assert.ok(spelled.includes(`sub_issues ${flag} sub_issue_id=`),
      `the rewrite must LAND: asked for ${flag} and the message does not carry it`);
    return spelled;
  };
  const typed = /sub_issues (?:-F|--field) sub_issue_id=/;
  const untyped = /sub_issues (?:-f|--raw-field) sub_issue_id=/;

  for (const flag of ["-F", "--field"]) {
    assert.match(spell(flag), typed, `${flag} sends the id typed, so the endpoint accepts it`);
    assert.doesNotMatch(spell(flag), untyped, `${flag} must not also read as the untyped flag`);
  }
  for (const flag of ["-f", "--raw-field"]) {
    assert.match(spell(flag), untyped, `${flag} sends the id as a string and the endpoint returns 422`);
    assert.doesNotMatch(spell(flag), typed, `${flag} must not satisfy the guard -- \`--raw-field\` ends in `
      + "`-field`, so a pattern without the second dash anchored would have let it through");
  }
});
