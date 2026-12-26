// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- imports `work-gate/pacing.ts`, which reads the GraphQL pool through an injected `run`; every probe here is a stub, and nothing is spawned (agent-org#1240)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRAPHQL_SWEEP_MINUTES, pacedUnread, primaryRefusedLanes } from "../../work-gate/pacing.ts";
import { readOpenRows } from "../../work-gate/reads.ts";
import { SIGNALS } from "../../org-health/thresholds.ts";
import { orgHealthReadings } from "../../org-health/fleet-build-readings.ts";
import { sweepOverdueReading } from "../../org-health/sweep-readings.ts";
import { type CanaryIo } from "../../org-health.ts";
import { EXIT as GATE_EXIT } from "../../work-gate/reads/read-memo-and-exit.ts";
import { offeredByShare } from "../../work-gate/causes/rows-offer.ts";
import { tickLanes } from "../../work-gate-program.ts";
import { exitPartial, outageThisTick } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { claimStallsNow } from "../../work-gate/claim-stall-tick.ts";
import { loadAllowlist, normaliseLine } from "../../ticks/repeating-lines.ts";
import { MINUTE, NOW } from "./pacing-fixture.ts";
import type { ExitRecorder, LaneSplit, OfferLineOptions, PacedSkip, StandInBody, StateDirectoryBody, StderrRead, SweepRepository } from "./lanes.types.ts";

/**
 * What `exitPartial` wrote and the code it exited with, with `process.exit` and stderr stood in for.
 *
 * @param split the refused lanes and the paced lanes, as `exitPartial` takes them
 * @param split.refused the lanes that could not be read
 * @param split.paced the lanes the pacing skipped
 * @param delivered how many lanes were delivered, passed on to `exitPartial`
 */
function partialSaid(split: LaneSplit, delivered = 2) {
  const written: string[] = [];
  let code: number | undefined;
  withStandIn(written, (c) => { code = c; }, () => exitPartialUnlessExit(split, delivered));
  return { line: written.join("").trim(), code };
}

function exitPartialUnlessExit(split: LaneSplit, delivered: number): void {
  try {
    exitPartial(split, delivered);
  } catch (error) {
    if ((error as Error).message !== "exit") throw error;
  }
}

/** Runs `body` with stderr captured into `written` and `process.exit` calling `onExit` and then throwing; both are put back after. */
function withStandIn(written: string[], onExit: ExitRecorder, body: StandInBody): void {
  const realWrite = standInStderr(written);
  const realExit = standInExit(onExit);
  try {
    body();
  } finally {
    process.stderr.write = realWrite;
    process.exit = realExit;
  }
}

/** Sends stderr into `captured`, and returns what stderr wrote to before. */
function standInStderr(captured: string[]): typeof process.stderr.write {
  const realWrite = process.stderr.write;
  process.stderr.write = ((chunk: string) => { captured.push(chunk); return true; }) as typeof process.stderr.write;
  return realWrite;
}

function standInExit(onExit: ExitRecorder): typeof process.exit {
  const realExit = process.exit;
  process.exit = ((c: number) => { onExit(c); throw new Error("exit"); }) as typeof process.exit;
  return realExit;
}

const PACED_LANES = ["the lanes of a11ign/control (no event named it, and it was read less than 15 minutes ago)", "the org-health reads"];

test("agent-org#1414: tickLanes hands the refused and the paced lanes apart, and `unread` is still both", () => {
  const io: CanaryIo = { read: () => null, write: () => {}, fileIncident: () => "https://example.test/1", log: () => {} };
  const lanes = (prs: any[] | null, pacedSkips: PacedSkip[]) =>
    tickLanes({ prs, readyRows: [], others: [], pacedSkips, unarmed: [], releaseRuns: null, ownerless: null, authorFallbacks: null, ejectedNetwork: null, conflictingIdle: null, verdictUndelivered: null, sessionPrOutside: null, boardTruthOffers: null, run: () => "", now: NOW, dir: "/state", io });
  const allPaced = lanes([], [{ refused: pacedUnread({ paced: true, belowFloor: true, remaining: 10 }, { others: true }) }, { refused: [] }]);
  assert.deepEqual(allPaced.refused, []);
  assert.deepEqual(allPaced.paced, ["the other repositories' lanes", "the org-health reads"]);
  assert.deepEqual(allPaced.unread, allPaced.paced, "PARTIAL still names every skipped lane");
  const both = lanes(null, [{ refused: ["the org-health reads"] }]);
  assert.deepEqual(both.refused, ["the pull-request list"]);
  assert.deepEqual(both.paced, ["the org-health reads"]);
  assert.deepEqual(both.unread, ["the pull-request list", "the org-health reads"]);
});

test("agent-org#1414: an all-paced PARTIAL says `skipped by pacing, none refused` and exits PACED; one refused lane keeps `could not read` and PARTIAL", () => {
  const paced = partialSaid({ refused: [], paced: PACED_LANES });
  assert.equal(paced.code, GATE_EXIT.PACED);
  assert.match(paced.line, /^PARTIAL: 2 lane\(s\) skipped by pacing, none refused: /);
  assert.doesNotMatch(paced.line, /could not read/);
  assert.match(paced.line, /NOT examined/, "a skip is still never reported clean");
  const refused = partialSaid({ refused: ["the Ready rows"], paced: PACED_LANES });
  assert.equal(refused.code, GATE_EXIT.PARTIAL);
  assert.match(refused.line, /^PARTIAL: could not read the Ready rows and the lanes of a11ign\/control/);
  assert.doesNotMatch(refused.line, /skipped by pacing/);
  assert.notEqual(GATE_EXIT.PACED, GATE_EXIT.PARTIAL);
});

test("agent-org#1414: the repeating-lines allowlist matches BOTH all-paced lines and NEITHER refused one", () => {
  const allow = loadAllowlist();
  const matched = (line: string) => allow.some((a) => a.pattern.test(normaliseLine(line)));
  assert.ok(matched(partialSaid({ refused: [], paced: PACED_LANES }).line), "the gate's all-paced line is allowlisted");
  const oneLane = PACED_LANES.slice(1);
  assert.ok(matched(partialSaid({ refused: [], paced: oneLane }, 39).line), "with one lane, and another order count");
  assert.ok(matched("lane(s) skipped by pacing, none refused; see the gate's stderr"), "the tick's reading of it");
  const refused = partialSaid({ refused: ["the Ready rows"], paced: PACED_LANES });
  assert.match(refused.line, /^PARTIAL: could not read /);
  assert.ok(!matched(refused.line), "the gate's refused line is not allowlisted");
  assert.ok(!matched(partialSaid({ refused: ["the pull-request list"], paced: [] }).line), "nor is a plain refusal");
  assert.ok(!matched("one lane could not be read; see the gate's stderr"), "nor is the tick's refused reading");
});

test("agent-org#1401: a tick whose primary lanes the pacing SKIPPED reads none of them as refused: no OUTAGE, and no `could not be read -- NO claim` line", () => {
  const nulls = { prs: [], readyRows: [], promotableRows: null, chairmanBlocked: null, openRows: null, claimedComments: [], offBoard: [], others: [] };
  assert.equal(outageThisTick({ ...nulls, primaryRead: false }), false, "the primary was not asked, so its nulls are not a refusal");
  assert.equal(outageThisTick({ ...nulls, primaryRead: true }), true);

  const logged: string[] = [];
  const log = (line: string) => { logged.push(line); };
  claimStallsNow(null, [], { prs: [], openRowsPaced: true, log });
  assert.ok(!logged.join("").includes("could not be read -- NO claim was evaluated"), "a skipped open-rows read is not `could not be read`");
  assert.match(logged.join(""), /the open rows were skipped by pacing this tick -- NO claim was evaluated/);
  logged.length = 0;
  claimStallsNow(null, [], { prs: [], openRowsPaced: false, log });
  assert.match(logged.join(""), /could not be read -- NO claim was evaluated/);
});

test("agent-org#1401: the offer says `PRODUCT ROW OFFER NOT READ` for rows the pacing skipped, and `NO PRODUCT ROW OFFERABLE` only for rows that were read", () => {
  const declaration = {
    code: [{ key: "", repo: "a11ign/a11ign" }],
    dora: [{ repo: "a11ign/a11ign", releasablePaths: ["packages/judge/"] }],
  };
  const starts = Array.from({ length: 10 }, (_, i) => ({ at: i, kind: "org" }));
  const org = { number: 20, title: "row 20", labels: [{ name: "ready" }], body: "## Region\n\n```\npackages/guards/src/rule.ts\n```\n\n## Acceptance\n\nA command.\n\n## Open-check\n\nA check.\n" };
  const lineFor = ({ paced }: OfferLineOptions) => {
    const lines: string[] = [];
    withOfferStateDirectory((stateDirectory) => {
      offeredByShare([org], { starts, declaration, paced, shareLog: (line: string) => { lines.push(line); }, shareMemory: { stateDir: stateDirectory, now: NOW } });
    });
    return lines.join("");
  };
  assert.equal(lineFor({ paced: true }), "PRODUCT ROW OFFER NOT READ (share 0/10): the open rows were skipped by pacing this tick\n");
  assert.ok(!lineFor({ paced: true }).includes("NO PRODUCT ROW OFFERABLE"), "nor a claim that the shelf is empty, which nobody read");
  assert.match(lineFor({ paced: false }), /^NO PRODUCT ROW OFFERABLE \(share 0\/10\)/);
});

test("agent-org#1401: a refused primary lane is named on PARTIAL, and a skipped primary names none", () => {
  const io: CanaryIo = { read: () => null, write: () => {}, fileIncident: () => "https://example.test/1", log: () => {} };
  const lanes = (primaryRefused: string[]) =>
    tickLanes({ prs: [], readyRows: [], others: [], pacedSkips: [], primaryRefused, unarmed: [], releaseRuns: null, ownerless: null, authorFallbacks: null, ejectedNetwork: null, conflictingIdle: null, verdictUndelivered: null, sessionPrOutside: null, boardTruthOffers: null, run: () => "", now: NOW, dir: "/state", io });
  const refused = lanes(["the open rows"]);
  assert.deepEqual(refused.refused, ["the open rows"]);
  assert.deepEqual(refused.unread, ["the open rows"]);
  assert.match(partialSaid({ refused: refused.refused, paced: refused.paced }).line, /^PARTIAL: could not read the open rows\. /);
  assert.deepEqual(lanes([]).refused, []);
});

test("agent-org#1401: primaryRefusedLanes names each primary lane that was asked and came back null, and none when the primary was not asked", () => {
  const allNull = { promotableRows: null, chairmanBlocked: null, openRowsRead: null };
  assert.deepEqual(primaryRefusedLanes(allNull, { primaryRead: true }), ["the promotable rows", "the chairman-blocked rows", "the open rows"]);
  assert.deepEqual(primaryRefusedLanes(allNull, { primaryRead: false }), []);
  assert.deepEqual(primaryRefusedLanes({ promotableRows: [], chairmanBlocked: [], openRowsRead: [] }, { primaryRead: true }), []);
});

/** Runs `run` with stderr captured, and returns what it returned with what it wrote to stderr. */
const stderrOf = (run: StderrRead) => {
  const captured: string[] = [];
  const write = standInStderr(captured);
  try {
    return { value: run(), said: captured.join("") };
  } finally {
    process.stderr.write = write;
  }
};

test("agent-org#1401: a refused open-rows read says gh's reason on stderr and still returns null; a read that works says nothing", () => {
  const refused = stderrOf(() => readOpenRows({ run: () => { throw new Error("HTTP 502: Bad Gateway\nmore"); }, conditional: null, home: false, webhook: false }) as unknown as string);
  assert.equal(refused.value, null);
  assert.equal(refused.said, "NOTE: the open rows could not be read (HTTP 502: Bad Gateway); read as refused\n");
  const answered = stderrOf(() => readOpenRows({ run: () => "[]", conditional: null, home: false, webhook: false }) as unknown as string);
  assert.deepEqual(answered.value, []);
  assert.equal(answered.said, "");
});

test("agent-org#1418: a repository unread past the sweep plus one tick is tripped and named with its age; a fresh one is clear; a missing stamp is UNKNOWN", () => {
  const sweeps = (repos: SweepRepository[]) => ({ now: NOW, sweeps: { sweepMinutes: GRAPHQL_SWEEP_MINUTES, repos } });
  const tripped = sweepOverdueReading(sweeps([{ name: "a11ign/a11ign", readAtMs: NOW - 40 * MINUTE }, { name: "a11ign/fresh", readAtMs: NOW - 5 * MINUTE }]));
  assert.equal(tripped.status, "tripped");
  assert.equal(tripped.signal, SIGNALS.SWEEP_OVERDUE);
  assert.match(tripped.detail, /^1 repository unread for longer than the sweep plus one tick: a11ign\/a11ign \(last whole read 40 min ago\)$/);
  assert.equal(tripped.discriminator, "repository-unread-past-sweep@a11ign/a11ign");
  assert.deepEqual(sweepOverdueReading(sweeps([{ name: "a11ign/a11ign", readAtMs: NOW - 17 * MINUTE }])), { signal: SIGNALS.SWEEP_OVERDUE, status: "clear", detail: "" });
  assert.deepEqual(sweepOverdueReading(sweeps([{ name: "a11ign/a11ign", readAtMs: NOW - 5 * MINUTE }])), { signal: SIGNALS.SWEEP_OVERDUE, status: "clear", detail: "" });
  const missing = sweepOverdueReading(sweeps([{ name: "a11ign/never-read" }]));
  assert.equal(missing.status, "unknown");
  assert.match(missing.detail, /^CANNOT_TELL: no whole read is stamped for a11ign\/never-read, so its age is not known$/);
  assert.notEqual(sweepOverdueReading(sweeps([{ name: "a11ign/a11ign", readAtMs: NOW - 5 * MINUTE }])).status, "unknown");
  const both = sweepOverdueReading(sweeps([{ name: "a11ign/a11ign", readAtMs: NOW - 40 * MINUTE }, { name: "a11ign/never-read" }]));
  assert.equal(both.status, "tripped");
  assert.match(both.detail, /a11ign\/a11ign \(last whole read 40 min ago\)/);
});

test("agent-org#1418: the production readings carry the sweep reading when the caller asks, and are silent when it does not", () => {
  const base = { now: NOW, lastMergedAt: NOW, work: null, redPrs: [], refusals: {}, drift: null, primarySince: null };
  const stale = { sweepMinutes: GRAPHQL_SWEEP_MINUTES, repos: [{ name: "a11ign/a11ign", readAtMs: NOW - 40 * MINUTE }] };
  const asked = orgHealthReadings({ ...base, sweeps: stale }).find((r) => r.signal === SIGNALS.SWEEP_OVERDUE);
  assert.equal(asked?.status, "tripped");
  assert.match(asked?.detail ?? "", /a11ign\/a11ign \(last whole read 40 min ago\)/);
  assert.equal(orgHealthReadings(base).some((r) => r.signal === SIGNALS.SWEEP_OVERDUE), false, "a caller that does not ask is silent");
});

function withOfferStateDirectory(run: StateDirectoryBody): void {
  const stateDirectory = mkdtempSync(join(tmpdir(), "offer-paced-"));
  try {
    run(stateDirectory);
  } finally {
    rmSync(stateDirectory, { recursive: true, force: true });
  }
}
