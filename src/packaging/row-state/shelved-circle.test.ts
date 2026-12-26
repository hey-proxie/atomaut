// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure readings over fixtures; nothing here reaches GitHub, a runner or the fleet.
/**
 * The host file is set first and the tool is imported after it, dynamically: the `await import` lines below stay after the `ATOMAUT_HOST` assignment.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { Asked } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { CircleOrder, Pr, Rows } from "./shelved-circle.types.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "shelved-circle-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
const GH_LOG = join(SCRATCH, "gh-calls.log");
mkdirSync(join(SCRATCH, "fakebin"));
writeFileSync(join(SCRATCH, "fakebin", "gh"), `#!/bin/sh\necho "$@" >> "${GH_LOG}"\nexit 1\n`);
chmodSync(join(SCRATCH, "fakebin", "gh"), 0o755);
process.env.PATH = `${join(SCRATCH, "fakebin")}:${process.env.PATH}`;

after(standInForFile(answeredAsBefore));

/**
 * What an empty repository's git answers, and what the recording `gh` below does: the call is noted and refused.
 * @param asked the program the gate asked for
 * @param asked.file the program's name
 * @param asked.args its arguments
 */
function answeredAsBefore({ file, args }: Asked) {
  if (file === "gh") {
    appendFileSync(GH_LOG, `${args.join(" ")}\n`);
    return { status: 1 };
  }
  if (file !== "git") return undefined;
  if (args[0] === "ls-files") return { stdout: "" };
  return args[0] === "ls-tree" ? { status: 128, stderr: "fatal: Not a valid object name\n" } : undefined;
}

const { fileOverlapReason, declaredClosedRows } = await import("../../row-claim/file-overlap-rule.ts");
const { orgHealthNow } = await import("../../work-gate/org-health.ts");
const { SIGNALS } = await import("../../org-health/thresholds.ts");
const { shelvedCircles, shelvedCircleReading } = await import("../../org-health/board-truth-and-access-readings.ts");
const { orgHealthReadings, orgHealthOrders } = await import("../../org-health/fleet-build-readings.ts");

const TRACKER = "a11ign/a11ign";
const LAB = "a11ign/lab";
const REGION = ["lab:tests/a.test.ts"];

const lab39 = (more: Partial<Pr> = {}): Pr => ({ number: 39, repo: LAB, labels: ["hold:ceo"], body: "Closes: none -- first slice\n\nWaiting-for: closed #4372\n", ...more });

const circlesOf = (prs: Pr[], rows: Rows = [], shelved = shelvedBy(prs)) =>
  shelvedCircles({ shelved, prs, rows, trackerRepo: TRACKER });
/**
 * B4's own refusal for row `number` against `prs`, exactly as the gate would shelve it: the PR's `closes` and `held` as `comparablePrFiles` reads them.
 * The shelving line comes from the real `fileOverlapReason`, so a change to B4's wording turns this file red rather than silently emptying it.
 * @param prs the pull requests that touch the region
 * @param blockedBy the rows each row waits on, by number; empty when none
 */
function shelvedBy(prs: Pr[], blockedBy: Record<number, number[]> = {}): Map<number, string> {
  const others = prs.map((pr) => ({ number: pr.number, repo: pr.repo as string, repoKey: "lab", files: ["tests/a.test.ts"], changedFiles: 1,
    closes: declaredClosedRows(pr.body, { prRepo: pr.repo as string, trackerRepo: TRACKER }), held: (pr.labels as string[]).some((label) => label.startsWith("hold:")) }));
  const { reason } = fileOverlapReason(REGION, others, { rowNumber: 4372, blockersOf: (row) => blockedBy[row] ?? [] });
  return reason === null ? new Map() : new Map([[4372, reason]]);
}

const nonEmptyFindings: number[] = [];
const counted = <T>(list: T[]): T[] => { if (list.length > 0) nonEmptyFindings.push(list.length); return list; };
const countedCircles = (prs: Pr[]): number => counted(circlesOf(prs)).length;

test("the 2026-10-09 shape: #4372 shelved against lab#39, held, `Waiting-for: closed #4372`, `Closes: none` -> a finding naming both", () => {
  const found = counted(circlesOf([lab39()]));
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.equal(found[0].row, 4372);
  assert.equal(found[0].pr, "#39 in a11ign/lab");
  assert.match(found[0].waits, /Waiting-for: closed #4372/);
  assert.match(found[0].declared, /Closes: none/);
  const reading = shelvedCircleReading({ circles: found });
  assert.equal(reading.status, "tripped");
  assert.match(reading.detail, /#4372.*#39 in a11ign\/lab/);
});

test("the same row shelved against an UNHELD, green PR is a real collision and not a circle", () => {
  const unheld = lab39({ labels: [] });
  assert.ok(shelvedBy([unheld]).has(4372), "B4 still shelves it: the collision is real");
  assert.deepEqual(circlesOf([unheld]), []);
  assert.equal(countedCircles([lab39()]), 1);
});

test("a PR that declares `Closes: a11ign/a11ign#4372` is the row's own PR: B4 does not shelve the row, so there is no finding", () => {
  const own = lab39({ body: "Closes: a11ign/a11ign#4305, a11ign/a11ign#4372\n\nWaiting-for: closed #4372\n" });
  assert.equal(shelvedBy([own]).size, 0, "B4 exempts the row's own PR");
  assert.deepEqual(circlesOf([own]), []);
  assert.deepEqual(circlesOf([own], [], new Map([[4372, `overlaps #39 in ${LAB}, which already touches: x`]])), [], "and even a stale shelving line is not named");
  assert.equal(countedCircles([lab39()]), 1);
});

test("the bare `Closes: #4305, #4372` in a layer repository's PR keeps the exemption off, and the finding says to qualify the number", () => {
  const bare = lab39({ body: "Closes: #4305, #4372\n\nWaiting-for: closed #4372\n" });
  const found = counted(circlesOf([bare]));
  assert.equal(found.length, 1);
  assert.match(found[0].declared, /bare `#4372` names a11ign\/lab's own issue.*a11ign\/a11ign#4372/);
});

test("the other routes back: a closed row's `blockedBy` edge and its `Waits-on-done-when` (a PR that is parked, not held, which B4's held-PR exemption does not cover)", () => {
  const quiet = lab39({ labels: ["parked"], body: "Closes: a11ign/a11ign#4305\n" });
  const shelved = shelvedBy([quiet], { 4305: [4372] });
  assert.ok(shelved.has(4372), "B4 shelves it: only a HELD PR is exempt");
  assert.deepEqual(circlesOf([quiet], [], shelved), [], "no route leads back, so a parked PR on the file with no wait on the row is not named");
  const edge = counted(circlesOf([quiet], [{ number: 4305, body: "", blockedBy: { nodes: [{ number: 4372 }] } }], shelved));
  assert.match(edge[0].waits, /#4305, is blockedBy #4372/);
  const done = counted(circlesOf([quiet], [{ number: 4305, body: "Waits-on-done-when: 4372.2\n" }], shelved));
  assert.match(done[0].waits, /#4305, `Waits-on-done-when: 4372\.\*`/);
});

test("parked and red PRs count as unable to merge; a shelving against another PR is not this PR's", () => {
  assert.equal(countedCircles([lab39({ labels: ["parked"] })]), 1);
  const red = lab39({ labels: [], statusCheckRollup: [{ __typename: "CheckRun", name: "ts", status: "COMPLETED", conclusion: "FAILURE", completedAt: "2026-10-09T01:00:00Z" }] });
  assert.equal(counted(circlesOf([red])).length, 1);
  assert.deepEqual(circlesOf([lab39()], [], new Map([[4372, `overlaps #390 in ${LAB}, which already touches: x`]])), [], "#390 is not #39");
});

test("the reading: a refused read is unknown, an empty list is clear, a circle is ordered to product-manager and ceo, keyed on the pair", () => {
  assert.equal(shelvedCircleReading({ circles: null }).status, "unknown");
  assert.equal(shelvedCircleReading({ circles: [] }).status, "clear");
  const circles = counted(circlesOf([lab39()]));
  const readings = orgHealthReadings({ now: Date.parse("2026-10-09T07:00:00Z"), lastMergedAt: null, work: null, redPrs: null, refusals: null, drift: null, primarySince: null, shelvedCircle: circles });
  assert.ok(readings.some((r) => r.signal === SIGNALS.SHELVED_CIRCLE && r.status === "tripped"));
  const orders = orgHealthOrders(readings).filter((o) => o.subject === SIGNALS.SHELVED_CIRCLE);
  assert.deepEqual(orders.map((o) => o.session).toSorted(compareCodeUnits), ["ceo", "product-manager"]);
  assert.match(orders[0].discriminator, /@4372:#39 in a11ign\/lab$/);
  assert.match(orders[0].prompt, /QUALIFIED/);
});

const NOW = Date.parse("2026-10-09T07:00:00Z");
const ROW_4372 = { number: 4372, labels: [{ name: "ready" }], blockedBy: { nodes: [] }, body: "## Region\n```\nlab:tests/a.test.ts\n```\n## Acceptance\nrun it\n## Open-check\ndone\n" };
/**
 * Runs the gate's tick for `pr` and returns the circle orders with the `gh` calls the tick made; the recording `gh` counts a call whatever seam makes it.
 * @param pr the pull request under test, held or unheld
 */
function gateTick(pr: Pr) {
  rmSync(GH_LOG, { force: true });
  const prFile = { number: pr.number, repo: LAB, repoKey: "lab", files: ["tests/a.test.ts"], changedFiles: 1,
    closes: declaredClosedRows(pr.body, { prRepo: LAB, trackerRepo: TRACKER }), held: (pr.labels as string[]).some((label) => label.startsWith("hold:")) };
  const decideArguments = { prs: [], required: [], readyRows: [ROW_4372], prFiles: [prFile], rowBranches: [], openRows: [ROW_4372], primaryDrift: null, claimRefusals: [] };
  const orders = orgHealthNow({ prsRead: [], keyedPrsRead: [pr], readyRead: [ROW_4372], openRowsRead: [ROW_4372], decideArgs: decideArguments, decided: [] } as never,
    { now: NOW, lastMergedAt: () => NOW, readCaptures: () => undefined, readLabJobs: () => [], log: () => {}, teamAccess: () => undefined } as never) as CircleOrder[];
  const calls = existsSync(GH_LOG) ? readFileSync(GH_LOG, "utf8").split("\n").filter(Boolean) : [];
  return { orders: orders.filter((o) => o.subject === SIGNALS.SHELVED_CIRCLE), calls };
}

test("the gate's tick against the 2026-10-09 shape (row #4372 shelved against lab#39, `Closes: none`) orders product-manager and ceo, and the unheld PR orders nobody", () => {
  const orders = counted(gateTick(lab39()).orders);
  assert.deepEqual(orders.map((o) => o.session).toSorted(compareCodeUnits), ["ceo", "product-manager"]);
  assert.match(orders[0].prompt, /row #4372 is shelved by B4 against #39 in a11ign\/lab/);
  assert.deepEqual(gateTick(lab39({ labels: [] })).orders, [], "CONTROL: the same PR unheld is a real collision");
  assert.deepEqual(gateTick(lab39({ body: "Closes: a11ign/a11ign#4372\n\nWaiting-for: closed #4372\n" })).orders, [], "CONTROL: its own PR is not shelved at all");
});

test("the gate's tick makes no `gh` call of its own for the circle", () => {
  assert.deepEqual(gateTick(lab39()).calls, []);
});

test("positive control: at least six cases above produced a non-empty list", () => {
  assert.ok(nonEmptyFindings.length >= 6, `only ${nonEmptyFindings.length} cases found a circle`);
});
