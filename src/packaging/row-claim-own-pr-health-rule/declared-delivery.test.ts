/**
 * `Delivers:` declarations: which rows a pull request declares, how a declared delivery clears a row in build, and what the refusal says while none does.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { inBuildReason } from "../../row-claim/own-pr-health-rule.ts";
import { lookupHeldRows } from "../../row-claim/own-pr-health-rule/held-row-facts.ts";
import { isInBuild } from "../../row-claim/own-pr-health-rule/in-build.ts";
import { deliveredRowsDeclaredBy, lookupDeliveringPr } from "../../row-claim/own-pr-health-rule/row-pulls.ts";
import type { CrossReference, FleetOptions } from "./declared-delivery.types.ts";
import { dependenciesOf, fakeWorld, heldRow, inBuild, pullOf } from "./own-pr-health-fixture.ts";

afterEach(() => forgetActivation());

/**
 * A row whose done-when a merge cannot satisfy, such as a host install or a fleet deploy, has a pull request that must say `Closes: none`, so a declared delivery is what clears it.
 * A declared delivery clears a row only when its pull request changes a path the row's Region declares, because a declaration alone is a claim its author wrote.
 * A declaration counts only as a line of its own, since a cross-reference also matches a prose mention.
 */
const delivered = { state: "OPEN" as const, proposesRegionPath: true };

test("#2026: a declared delivery clears the row its `Closes: none` PR could not", () => {
  assert.equal(inBuildReason([{ ...inBuild, number: 2000, deliveringPr: delivered }]), null,
    "the commit IS proposed; `Closes:` simply cannot say so without auto-closing a row that owes a host step");
});

test("#2026: a declared delivery that proposes NO Region path leaves the row in build", () => {
  const reason = inBuildReason([{ ...inBuild, number: 2000,
    deliveringPr: { ...delivered, proposesRegionPath: false } }]);
  assert.ok(reason, "a declaration is a claim; changing one of the row's declared files is the proposal");
  assert.match(reason as string, /#2000 is IN BUILD/);
});

test("#2026: a declared delivery that was CLOSED unmerged leaves the row in build", () => {
  assert.ok(inBuildReason([{ ...inBuild, deliveringPr: { ...delivered, state: "CLOSED" } }]));
});

test("#2026: a MERGED declared delivery clears it too — the row stays open for its host step", () => {
  assert.equal(inBuildReason([{ ...inBuild, deliveringPr: { ...delivered, state: "MERGED" } }]), null);
});

test("#2026: isInBuild's delivery clause is load-bearing in both halves", () => {
  assert.equal(isInBuild({ ...inBuild, deliveringPr: delivered }), false);
  assert.equal(isInBuild({ ...inBuild, deliveringPr: { ...delivered, state: "MERGED" } }), false);
  assert.equal(isInBuild({ ...inBuild, deliveringPr: { ...delivered, state: "CLOSED" } }), true);
  assert.equal(isInBuild({ ...inBuild, deliveringPr: { ...delivered, proposesRegionPath: false } }), true);
  assert.equal(isInBuild({ ...inBuild, deliveringPr: undefined }), true,
    "and a row nobody declared a delivery for reads exactly as it did before this clause existed");
});


test("#2026: `Delivers:` is a LINE OF ITS OWN, so a row cited in prose declares nothing", () => {
  assert.deepEqual(deliveredRowsDeclaredBy("Delivers: #2000"), [2000]);
  assert.deepEqual(deliveredRowsDeclaredBy("body\n\nDelivers: #2000\n\nmore"), [2000]);
  assert.deepEqual(deliveredRowsDeclaredBy("**Delivers:** #2000"), [2000], "bolded, as PR bodies here are");
  assert.deepEqual(deliveredRowsDeclaredBy("this is the shape #2000 hit"), [],
    "a prose mention is not a declaration, which is exactly what a cross-reference cannot tell apart");
  assert.deepEqual(deliveredRowsDeclaredBy("see what it Delivers: #2000 eventually"), [],
    "and not mid-sentence either — `Acceptance:` and `Closes:` are lines of their own and so is this");
});

test("#2026: one pull request may declare more than one row, and `none` declares nothing", () => {
  assert.deepEqual(deliveredRowsDeclaredBy("Delivers: #2000, #2002"), [2000, 2002],
    "taking only the first would clear one row and hold the other with nothing to say why");
  assert.deepEqual(deliveredRowsDeclaredBy("Delivers: none -- it finishes no row"), []);
  assert.deepEqual(deliveredRowsDeclaredBy(""), []);
  assert.deepEqual(deliveredRowsDeclaredBy("Delivers: #2000\nDelivers: #2000"), [2000], "no repeats");
});


/**
 * What the timeline answers for a pull request that cross-references a row: its number, state and body. An issue cross-reference arrives as `{}`, since it matches no inline fragment.
 * @param pr the cross-referencing pull request as the timeline answers it
 * @param pr.number its number
 * @param pr.state its state
 * @param pr.body its body
 */
const crossRef = (pr: CrossReference) => ({ number: pr.number, state: pr.state, body: pr.body });

/**
 * A world where row 2000's timeline is `nodes`, and each pull request in `paths` changes the paths it names. The timeline asks for no file lists, since a hundred nested file connections have no single cursor, so the files are read off the one pull request that declared.
 * @param nodes the cross-references the timeline returns for row 2000
 * @param paths the changed paths of each pull request, keyed by its number
 */
function oneDelivery(nodes: object[], paths: Record<number, string[]> = {}) {
  const world = fakeWorld();
  world.rules.crossReferences.set(`${world.repo}#2000`, nodes);
  for (const [number, files] of Object.entries(paths)) pullOf(world, Number(number), { files });
  return world;
}


test("#2026: the timeline is the CANDIDATE set and the declaration is the filter", () => {
  const nodes = [
    {}, {},
    crossRef({ number: 2011, state: "MERGED", body: "Delivers: #2000\n" }),
    crossRef({ number: 2030, state: "MERGED", body: "mentions #2000 in prose" }),
    crossRef({ number: 2044, state: "MERGED", body: "also mentions #2000" }),
  ];
  const world = oneDelivery(nodes, { 2011: ["packages/agent-org/host/x"], 2044: ["docs/b.md"] });
  assert.deepEqual(lookupDeliveringPr(2000, dependenciesOf(world)),
    { number: 2011, state: "MERGED", changedPaths: ["packages/agent-org/host/x"] },
    "#2030 and #2044 are real cross-references of #2000 that delivered nothing — reading the timeline "
    + "alone would have picked the last of the three");
});

test("#2026: a declaration naming ANOTHER row is not a declaration of this one", () => {
  const world = oneDelivery([crossRef({ number: 9, state: "OPEN", body: "Delivers: #2002" })], { 9: ["a.ts"] });
  assert.equal(lookupDeliveringPr(2000, dependenciesOf(world)), undefined);
});

test("#2026: nothing declaring is `undefined` and a failed lookup is `null` — different states", () => {
  const world = oneDelivery([]);
  assert.equal(lookupDeliveringPr(2000, dependenciesOf(world)), undefined);
  world.failures.set("crossReferencingPullsOf", new Error("gh: network"));
  assert.deepEqual(lookupDeliveringPr(2000, dependenciesOf(world)), { unreadable: "the pull requests that declare row 2000" },
    "an inconclusive answer must never read as 'nothing in build', which would defeat the rule");
  const refusedTimeline = oneDelivery([crossRef({ number: 2011, state: "OPEN", body: "Delivers: #2000" })], { 2011: ["a.ts"] });
  refusedTimeline.rules.crossReferences.set(`${refusedTimeline.repo}#2000`, new Error("gh: GraphQL 502"));
  assert.deepEqual(lookupDeliveringPr(2000, dependenciesOf(refusedTimeline)), { unreadable: "the pull requests that declare row 2000" }, "a timeline that cannot be read to its end is a failed lookup, not a short answer");
});

test("#2026: the timeline asks for no file lists; the files are read off the ONE pull request that declared", () => {
  const world = oneDelivery([crossRef({ number: 2011, state: "OPEN", body: "Delivers: #2000" }), crossRef({ number: 2030, state: "OPEN", body: "mentions #2000" })],
    { 2011: ["a.ts"], 2030: ["b.ts"] });
  lookupDeliveringPr(2000, dependenciesOf(world));
  assert.deepEqual(world.calls, [`crossReferencingPullsOf ${world.repo}#2000`, `changedPathsOfPull ${world.repo}#2011`],
    "one read of the candidate set, then the changed files of the declaring pull request and no other");
});


/**
 * The world `lookupHeldRows` drives: `worker-capture` holds row 2000 with `region`, a pull request that closes it in `closingPr` (if any), and the timeline and files the delivery lookup reads. A row already cleared by `Closes:` asks no delivery lookup, because a cleared row cannot be cleared harder. A failed delivery lookup leaves its row in build rather than inconclusive, since that lookup can only clear a row.
 * @param options the fixture: the row's Region, its closing pull request's state, the timeline and the files
 * @param options.closingPr the state of the pull request that closes row 2000, when there is one
 * @param options.region the row's Region section text
 * @param options.timelineNodes the cross-references the timeline returns
 * @param options.filePaths the changed paths of each pull request, keyed by its number
 */
const fleet = (options: FleetOptions) => {
  const { closingPr, region, timelineNodes = [], filePaths = {} } = options;
  const filePathEntries = Object.entries(filePaths);
  const world = fakeWorld();
  heldRow({ world, session: "worker-capture", number: 2000, over: { body: `## Region\n\n${region}\n` } });
  if (closingPr) pullOf(world, 2011, { state: closingPr, closes: [2000], headRefOid: "abc" });
  world.rules.crossReferences.set(`${world.repo}#2000`, timelineNodes);
  for (const [number, files] of filePathEntries) pullOf(world, Number(number), { files });
  const seen = () => world.calls.map((call) => call.split(" ", 1)[0]);
  return { world, seen, rows: lookupHeldRows("worker-capture", 2026, dependenciesOf(world)) };
};


const REGION = "```\npackages/agent-org/host/units.mjs\n```";

test("#2026: a row already cleared by `Closes:` costs NO delivery lookup", () => {
  const { seen, rows } = fleet({ closingPr: "OPEN", region: REGION });
  assert.ok(rows, "the held rows were read");
  assert.equal(inBuildReason(rows), null);
  assert.ok(seen().includes("closingPullsOf"), "the control: the closing pull request WAS asked for");
  assert.ok(!seen().includes("crossReferencingPullsOf"), `the delivery lookup must not run — reads were ${seen().join(",")}`);
});

test("#2026: a row in build IS asked, and the Region overlap is the tree's own `regionCovers`", () => {
  const { seen, rows } = fleet({ region: REGION, timelineNodes: [
    crossRef({ number: 2011, state: "OPEN", body: "Closes: none -- the host install finishes it\n"
      + "Delivers: #2000\n" })], filePaths: { 2011: ["packages/agent-org/host/units.mjs"] } });
  assert.ok(seen().includes("crossReferencingPullsOf"));
  assert.deepEqual(rows?.[0].deliveringPr, { state: "OPEN", proposesRegionPath: true });
  assert.equal(inBuildReason(rows ?? []), null, "#2026's own open-check, end to end");
});

test("#2026: a declaring PR that touches none of the Region's files still leaves the row in build", () => {
  const { rows } = fleet({ region: REGION, timelineNodes: [
    crossRef({ number: 2011, state: "OPEN", body: "Delivers: #2000" })],
  filePaths: { 2011: ["docs/unrelated.md"] } });
  assert.deepEqual(rows?.[0].deliveringPr, { state: "OPEN", proposesRegionPath: false });
  assert.ok(inBuildReason(rows ?? []), "the row's own bar: a PR that never proposed its commits clears nothing");
});

test("#2026: a DIRECTORY Region entry covers the file beneath it, because `regionCovers` says so", () => {
  const { rows } = fleet({ region: "packages/agent-org/host/", timelineNodes: [
    crossRef({ number: 2011, state: "OPEN", body: "Delivers: #2000" })],
  filePaths: { 2011: ["packages/agent-org/host/x.mjs"] } });
  assert.equal(rows?.[0].deliveringPr?.proposesRegionPath, true);
});


test("#2026: the refusal names the `Delivers:` line, by row number, and what makes it count", () => {
  const reason = String(inBuildReason([{ ...inBuild, number: 2000 }]));
  assert.match(reason, /add a line reading `Delivers: #2000`/,
    "by NUMBER, so the line is copy-pasteable rather than a template the reader fills in wrong");
  assert.match(reason, /open or merged AND changes at least one path/,
    "and the second condition, or the remedy is followable and still fails");
  assert.match(reason, /`## Region`/, "naming WHERE those paths are declared");
});

test("#2026: the remedy is printed only in the refusal, and mutating it out goes red", () => {
  const withoutTheRemedy = String(inBuildReason([{ ...inBuild, number: 2000 }]))
    .replace(/\n {2}If a pull request ALREADY PROPOSES[\s\S]*$/, "");
  assert.doesNotMatch(withoutTheRemedy, /Delivers:/,
    "the mutation genuinely removes what those assertions look at");
  assert.match(withoutTheRemedy, /#2000 is IN BUILD/,
    "and it is still recognisably the same refusal, so the mutation changes the MEANING, not the subject");
  assert.equal(inBuildReason([{ ...inBuild, deliveringPr: delivered }]), null,
    "while a row that is NOT refused is handed no remedy at all");
});

test("#2026: a FAILED delivery lookup leaves the row IN BUILD — the clause fails to not clearing", () => {
  const world = fakeWorld();
  heldRow({ world, session: "worker-capture", number: 2000, over: { body: `## Region\n\n${REGION}\n` } });
  world.failures.set("crossReferencingPullsOf", new Error("gh: GraphQL 502"));
  const rows = lookupHeldRows("worker-capture", 2026, dependenciesOf(world));
  assert.notEqual(rows, null, "the HELD reading answered, so the claim is not inconclusive overall");
  assert.equal(rows?.[0].deliveringPr, undefined);
  assert.ok(inBuildReason(rows ?? []), "a new clause must not change the rule's behaviour under failure");
});
