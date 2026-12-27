import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { isSettledGreenOf, unrequiredRedOf } from "../ticket-mode/reviewer-gate/verdict-orders.ts";
import { clearedByOf, checkMarkersOf } from "./review-gate.ts";
import { forgetActivation } from "../plugins/active.ts";

afterEach(() => forgetActivation());

const NOW = Date.parse("2026-10-16T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const red = (name: string) => ({ name, status: "COMPLETED", conclusion: "FAILURE", completedAt: new Date(NOW - 3 * HOUR).toISOString() });
const green = (name: string) => ({ name, status: "COMPLETED", conclusion: "SUCCESS", completedAt: new Date(NOW - 3 * HOUR).toISOString() });

test("a marker naming an act the gate does not know (`edit`) is no marker", () => {
  assert.equal(clearedByOf("Cleared-by: edit"), null);
  assert.equal(clearedByOf("Please wait.\nCleared-by: review"), "review");
  assert.equal(clearedByOf("A line that quotes Cleared-by: review inside a sentence"), null);
  assert.equal(clearedByOf(null), null);
});

test("the marker is read from each check's newest run only", () => {
  const markers = checkMarkersOf([
    { id: 10, name: "gate", summary: "Cleared-by: review" },
    { id: 11, name: "gate", summary: "re-run without the marker" },
    { id: 12, name: "changeset", summary: "Cleared-by: human" },
  ]);
  assert.deepEqual(markers, { changeset: "human" });
});

const LAB_144 = { statusCheckRollup: [green("gate"), green("refusalOwners"), green("checks (own)"), red("checks (cross-repo)")] };
const LAB_REQUIRED = ["gate", "refusalOwners", "checks (own)"];

test("A11-175: settledGreenOf counts only the required checks, and every check when the list is null or empty", () => {
  assert.equal(isSettledGreenOf(LAB_144, null), false, "with no list every check counts, so the red unrequired one holds it: the incident");
  assert.equal(isSettledGreenOf(LAB_144), false, "the list defaults to none read");
  assert.equal(isSettledGreenOf(LAB_144, []), false, "a branch that requires nothing counts every check, as the board's failing checks do");
  assert.equal(isSettledGreenOf(LAB_144, LAB_REQUIRED), true, "the required checks are green and the red one is not required");
  const running = { statusCheckRollup: [green("gate"), { name: "checks (own)", status: "IN_PROGRESS", conclusion: null }, red("checks (cross-repo)")] };
  assert.equal(isSettledGreenOf(running, ["gate", "checks (own)"]), false, "a required check still running has not settled");
  assert.equal(isSettledGreenOf({ statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE" }, green("checks (own)")] }, LAB_REQUIRED.slice(0, 1)), false, "a required check that failed holds it");
  assert.equal(isSettledGreenOf({ statusCheckRollup: [green("gate")] }, LAB_REQUIRED), false, "a required check that has not reported is not settled");
  assert.equal(isSettledGreenOf({ statusCheckRollup: [{ name: "gate", status: "IN_PROGRESS", conclusion: null }, red("checks (cross-repo)")] }, ["checks (own)"]), false, "none of the required checks has reported");
  const rerun = { statusCheckRollup: [{ ...red("checks (own)"), completedAt: new Date(NOW - 5 * HOUR).toISOString() }, green("checks (own)"), green("gate")] };
  assert.equal(isSettledGreenOf(rerun, ["checks (own)", "gate"]), true, "the newest run of a required check is the one that counts");
});

test("A11-175: unrequiredRedOf names the checks that failed and are not required, once each, and none when every check counts", () => {
  assert.deepEqual(unrequiredRedOf(LAB_144, LAB_REQUIRED), ["checks (cross-repo)"]);
  assert.deepEqual(unrequiredRedOf(LAB_144, null), [], "with no list every check counts, so none is left out");
  assert.deepEqual(unrequiredRedOf(LAB_144, []), []);
  assert.deepEqual(unrequiredRedOf({ statusCheckRollup: [green("gate"), { name: "checks (cross-repo)", status: "IN_PROGRESS", conclusion: null }] }, ["gate"]), [], "an unrequired check still running is not red");
  assert.deepEqual(unrequiredRedOf({ statusCheckRollup: [red("gate"), green("lint")] }, ["lint"]), ["gate"]);
  const twice = { statusCheckRollup: [red("checks (cross-repo)"), red("checks (cross-repo)"), green("gate")] };
  assert.deepEqual(unrequiredRedOf(twice, ["gate"]), ["checks (cross-repo)"]);
});
