/**
 * Closed rows whose holder herdr no longer lists lose their claim labels, and the standing seats' days and the ten-minute grace that govern them (#3883, #3900, #745).
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { holdRepository, withRepositoryReads } from "../../plugins/fakes/reports/code-host-health.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { closedClaimLabelsWhenListed } from "../../work-gate/causes/rows-claims-closed.ts";
import { labelsToStrip as labelsToStripOfLeaf, stripClaimLabelsVia } from "../../claims/claim-label-strip.ts";
import { labelsToStrip as labelsToStripOfCloser } from "../../close-rows-for-merged-pr.ts";
import { noGh, org } from "./closed-row-ends-instance-fixture.ts";
import type { ClosedRow, HoldingOptions, StripRequest } from "./closed-row-debris-strip.types.ts";

afterEach(() => forgetActivation());

const stale = (number: number, ...names: string[]) => ({ number, labels: names.map((name) => ({ name })) });
/** The home tracker's repository, and a second declared tracker's. */
const HOME = "a11ign/a11ign";
/**
 * The fake code host holding `rows` as CLOSED rows still carrying a claim (the home tracker's, or a second tracker's where `repo` is set: `holdRepository`, `trackers` naming those that hold none), WATCHED: `edits()`
 * are the label removals it was asked for, in order. With `aim`, its by-label read is answered from the tracker the read's `run` was AIMED at
 * (core aims a tracker's read by handing the operation a `run` that names the repository, which an operation over the world never calls): the test's `run` answers the repository it was aimed at, and the code host reads that tracker's rows.
 * @param rows the closed rows the fake holds, each with its number, labels and close time
 * @param options the fake's settings
 * @param options.refuse the row number whose label removal fails as GitHub fails it
 * @param options.trackers the other trackers that hold no rows
 * @param options.aim whether the by-label read follows the repository its `run` was aimed at
 */
function holdingClosedRows(rows: ClosedRow[], { refuse, trackers = [], aim = false }: HoldingOptions = {}) {
  const host = withRepositoryReads(createFakeCodeHost());
  const { rowsWorld: world } = host;
  world.repo = HOME;
  const made = (row: ClosedRow) => fakeRow(world, row.number, { state: "CLOSED", labels: row.labels.map((label) => (typeof label === "string" ? label : String(label.name))), closedAt: row.closedAt ?? null });
  const homeRows = rows.filter((candidate) => candidate.repo === undefined);
  for (const row of homeRows) world.rows.set(row.number, made(row));
  const repositories = new Set([...trackers, ...rows.flatMap((row) => (row.repo === undefined ? [] : [row.repo]))]);
  for (const repository of repositories) holdRepository(world, repository, { rows: rows.filter((row) => row.repo === repository).map(made) });
  if (refuse !== undefined) {
    const strip = host.rows!.removeLabelsFromRow;
    host.rows!.removeLabelsFromRow = (request) => { if (request.number === refuse) throw new Error("HTTP 502"); return strip(request); };
  }
  if (aim) {
    const read = host.rows!.readRowsByLabel;
    host.rows!.readRowsByLabel = (ask) => read({ ...ask, repo: ask.run(["fake-aim"]) });
  }
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  const requests = (op: string) => watched.calls.filter((call) => call.op === op).map((call) => call.request);
  return { world, requests, edits: (): StripRequest[] => requests("removeLabelsFromRow").map(({ repo, number, labels }) => ({ repo, number, labels })) };
}

test("#3883 (6) the read: asked once, labels only, closed + in-progress, and ONLY with a COMPLETE listing (a partial listing reads every live holder as absent)", () => {
  const held = holdingClosedRows([stale(1, "in-progress")]);
  assert.equal(closedClaimLabelsWhenListed(null, noGh), null);
  assert.equal(closedClaimLabelsWhenListed([{ label: "worker-9", status: "idle" }], noGh), null, "neither standing pane listed");
  assert.equal(held.requests("readRowsByLabel").length, 0, "no call made for either");
  const asked = closedClaimLabelsWhenListed(org(), noGh, [undefined])!;
  assert.deepEqual(asked.rows?.map(({ number, labels }) => ({ number, labels })), [stale(1, "in-progress")], "the connection's `labels { nodes }` is back as the array the strip reads");
  assert.equal(held.requests("readRowsByLabel").length, 1);
  const [ask] = held.requests("readRowsByLabel");
  assert.deepEqual([ask.label, ask.state], ["in-progress", "CLOSED"]);
  assert.match(ask.select, /^number labels\(first:50\)\{nodes\{name\}\} closedAt$/, "number, labels and closedAt");
  assert.doesNotMatch(ask.select, /comments|body/, "no comments: the page is the debris and nothing else");
  held.world.failures.set("readRowsByLabel", new Error("502"));
  assert.deepEqual(closedClaimLabelsWhenListed(org(), noGh, [undefined])?.rows, null, "a refusal is null, never []");
});

test("#3883 (8) ONE COPY: the close path re-exports the leaf's strip, which reports what it did", () => {
  assert.equal(labelsToStripOfCloser, labelsToStripOfLeaf);
  const said: string[] = [];
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = "r/r";
  world.rows.set(1, fakeRow(world, 1, { state: "CLOSED", labels: ["in-progress", "was-ready"] }));
  substituteCodeHost(host);
  assert.equal(stripClaimLabelsVia(1, ["answer:x", "was-ready"], { repo: "r/r", gh: () => { throw new Error("must not be called"); }, say: (line) => { said.push(line); } }), "nothing");
  assert.deepEqual(world.rows.get(1)?.labels, ["in-progress", "was-ready"], "nothing to strip asks the code host for nothing");
  assert.equal(stripClaimLabelsVia(1, ["in-progress"], { repo: "r/r", gh: () => "", say: (line) => { said.push(line); }, logPrefix: "SWEEP" }), "stripped");
  assert.match(said[0], /^SWEEP: #1 stripped in-progress\.$/);
  assert.deepEqual(world.rows.get(1)?.labels, ["was-ready"], "the claim label is off the row and the record of what it was stays");
  world.failures.set("removeLabelsFromRow", new Error("HTTP 502"));
  assert.equal(stripClaimLabelsVia(1, ["in-progress"], { repo: "r/r", gh: () => "", say: (line) => { said.push(line); }, logPrefix: "SWEEP" }), "failed", "a refused edit is reported, never thrown");
  assert.match(said[1], /^SWEEP: #1 closed but COULD NOT STRIP in-progress -- HTTP 502$/);
});

test("#3883 (9) the read is counted in GH_READS", () => {
  assert.match(GH_READS.conditionalOnCompleteHerdrListing, /readClosedClaimLabelRows/);
  assert.match(GH_READS.conditionalOnCompleteHerdrListing, /api graphql repository\.issues\(labels: in-progress, states: CLOSED\)/, "#5050: a connection, not `issue list --label`, which `gh` sends as a search");
  assert.match(GH_READS.conditionalOnCompleteHerdrListing, /number,labels,closedAt/);
});
