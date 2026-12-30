/**
 * Closed rows whose holder herdr no longer lists lose their claim labels, and the standing seats' days and the ten-minute grace that govern them (#3883, #3900, #745).
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { labelsToStrip as labelsToStripOfLeaf, stripClaimLabelsVia } from "../../claims/claim-label-strip.ts";
import { labelsToStrip as labelsToStripOfCloser } from "../../close-rows-for-merged-pr/close-rows-for-merged-pr.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";

afterEach(() => forgetActivation());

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
