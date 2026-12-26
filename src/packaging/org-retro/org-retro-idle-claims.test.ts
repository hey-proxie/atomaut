// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Worker-hours idle on a claimed row: the read over the code host's claimed rows and open pull requests, and the readings line it is recorded on.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { holdRepository, withRepositoryReads } from "../../plugins/fakes/reports/code-host-health.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { buildReport, READINGS_FILE, parseReadings } from "../../org-retro/journal-stats-and-verdicts.ts";
import { renderReport, recordReading } from "../../org-retro.ts";
import { readIdleClaimedHours } from "../../org-retro/retro-window-and-journal-patterns.ts";
import { HAND_FIXES_ONE, HOUR_MS, NOW } from "./org-retro-fixture.ts";
import type { IdleCodeHostFacts, IdleReadingInput } from "./org-retro-idle-claims.types.ts";

afterEach(() => forgetActivation());

/** A project with TWO trackers and one code repository, and the fake code host over it: six of the holders sit on the second tracker, so a read of the home tracker alone reads 60. */
const TWO_TRACKERS = { tracker: [{ key: "a11ign", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }], code: [{ key: "a11ign", repo: "a11ign/a11ign" }] } as never;
const claimedRow = (number: number, session: string, claimedAt: number) => ({ number, labels: [{ name: "claimed" }, { name: `session:${session}` }],
  comments: Number.isNaN(claimedAt) ? [] : [{ body: "<!-- row-claim: claim record -->\nClaim record -- claimed by", createdAt: new Date(claimedAt).toISOString() }] });

function idleReading({ holders, prs = [], declare = {}, ledger = "" }: IdleReadingInput) {
  const stateDirectory = temporaryDirectory("org-retro-idle-");
  mkdirSync(join(stateDirectory, "worker-state"));
  for (const [session, declaredAt] of Object.entries(declare)) {
    writeFileSync(join(stateDirectory, "worker-state", `${session}.json`), JSON.stringify({ session, state: "waiting-ci", at: declaredAt, pr: { number: 1 } }));
  }
  writeFileSync(join(stateDirectory, "wake-ledger"), ledger);
  codeHostOf({ holders, prs });
  return readIdleClaimedHours({ now: NOW, stateDir: stateDirectory, declaration: TWO_TRACKERS });
}

/**
 * The fake code host over the two trackers: each holder is an open row of its tracker carrying the claim label and its `session:` label, with the claim record among its comments (an undated claim has none);
 * the project's code repository (the first tracker's) holds the open pull requests, each labelled with its holder's session, and no merged one.
 * @param given the claimed rows and the open pull requests to fake
 * @param given.holders the claimed rows, each with its tracker index, row number, session and claim time
 * @param given.prs the open pull requests, each with its holder's session
 */
function codeHostOf({ holders, prs }: IdleCodeHostFacts) {
  const host = withRepositoryReads(createFakeCodeHost());
  const repos = ["a11ign/a11ign", "a11ign/agent-org"];
  for (const [tracker, repository] of repos.entries()) holdRepository(host.rowsWorld, repository, {
    rows: holders.filter((h) => h.tracker === tracker).map((h) => fakeRow(host.rowsWorld, h.row, { labels: ["in-progress", `session:${h.session}`],
      comments: claimedRow(h.row, h.session, h.claimedAt).comments.map((c, id) => ({ id: id + 1, ...c })) })),
    pulls: tracker === 0 ? prs.map((p, i) => ({ number: i + 1, body: "", headRefName: `b${i}`, labels: [`session:${p.session}`], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-10-01T00:00:00Z", comments: [] })) : [],
  });
  substituteCodeHost(host);
  return host;
}

test("POSITIVE CONTROL: twelve keyed holders idle ten hours across two trackers read 120, and a holder with a fresh declaration reads 0", () => {
  const idleFor10h = Array.from({ length: 12 }, (_, i) => ({ tracker: i % 2, row: 100 + i, session: `worker-${i}`, claimedAt: NOW - 10 * HOUR_MS }));
  const all = idleReading({ holders: idleFor10h });
  assert.equal(all?.hours, 120, "12 holders x 10 h, each tracker's rows counted");
  assert.equal(all?.idleClaims, 12);
  assert.equal(idleReading({ holders: idleFor10h.filter((h) => h.tracker === 0) })?.hours, 60, "the home tracker alone would read half: the second tracker is part of the number");
  const declared = idleReading({ holders: [idleFor10h[0]], declare: { "worker-0": NOW - 9 * HOUR_MS } });
  assert.equal(declared?.hours, 0, "a declaration made after the claim excuses the holder");
  assert.equal(declared?.claims, 1, "and the row is still counted as a claimed row");
  const withPr = idleReading({ holders: [idleFor10h[0]], prs: [{ session: "worker-0" }] });
  assert.equal(withPr?.hours, 0, "an open pull request of the holder (by session label) is not idle either");
});

test("a declaration older than the claim, or than the holder's last turn start, is stale: idle from the later of them", () => {
  const holder = { tracker: 0, row: 7, session: "worker-7", claimedAt: NOW - 10 * HOUR_MS };
  assert.equal(idleReading({ holders: [holder], declare: { "worker-7": NOW - 12 * HOUR_MS } })?.hours, 10, "declared before the claim");
  const turnStart = NOW - 4 * HOUR_MS;
  const ledger = `${turnStart}\tworker-7/ready-row-unclaimed/7\n`;
  assert.equal(idleReading({ holders: [holder], declare: { "worker-7": NOW - 6 * HOUR_MS }, ledger })?.hours, 4, "declared, then a new turn began: the floor runs from that turn's start");
});

test("a claim older than the window counts only the window, and an undated claim is named and not counted", () => {
  assert.equal(idleReading({ holders: [{ tracker: 0, row: 8, session: "worker-8", claimedAt: NOW - 30 * HOUR_MS }] })?.hours, 24);
  const undated = idleReading({ holders: [{ tracker: 0, row: 9, session: "worker-9", claimedAt: NaN }] });
  assert.deepEqual(undated?.undated, ["a11ign/a11ign#9"]);
  assert.equal(undated?.hours, 0);
});

test("a refused list is unknown, never 0, and the number is in the report and the readings line", () => {
  const stateDirectory = temporaryDirectory("org-retro-idle-");
  substituteCodeHost(createFakeCodeHost());
  assert.equal(readIdleClaimedHours({ now: NOW, stateDir: stateDirectory, declaration: TWO_TRACKERS }), null, "no tracker list: the code host holds neither tracker");
  const noPullRequests = codeHostOf({ holders: [], prs: [] });
  assert.notEqual(readIdleClaimedHours({ now: NOW, stateDir: stateDirectory, declaration: TWO_TRACKERS }), null, "CONTROL: held, empty trackers and no pull requests read as 0");
  noPullRequests.rowsWorld.failures.set("openPullsNamingRowsOf", new Error("HTTP 502"));
  assert.equal(readIdleClaimedHours({ now: NOW, stateDir: stateDirectory, declaration: TWO_TRACKERS }), null, "no open pull-request list");
  noPullRequests.rowsWorld.failures.clear();
  noPullRequests.rowsWorld.failures.set("readRowsSince", new Error("HTTP 502"));
  assert.equal(readIdleClaimedHours({ now: NOW, stateDir: stateDirectory, declaration: TWO_TRACKERS }), null, "no merged-pull-request list");
  const reading = { hours: 120, claims: 12, idleClaims: 12, undated: [] };
  const base = { merged: [], openPrs: [], journal: "", ledger: "", turns: [], handFixes: HAND_FIXES_ONE, readings: parseReadings("") };
  const report = buildReport({ ...base, idleClaimedHours: reading }, NOW);
  assert.equal(report.numbers.idleClaimedHours, 120);
  assert.match(renderReport(report), /^- Worker-hours idle on a claimed row with no declaration: 120 \(12 of 12 claimed rows across every declared tracker; a floor/m, "printed in the report");
  assert.match(renderReport(report), /^- Worker-hours idle on a claimed row with no declaration: (better|worse|same|no baseline|unknown) \(now 120/m, "and trended");
  assert.equal(buildReport(base, NOW).numbers.idleClaimedHours, null, "a read nobody made is null, not 0");
  assert.match(renderReport(buildReport({ ...base, idleClaimedHours: null }, NOW)), /^- Worker-hours idle on a claimed row with no declaration: unknown \(/m);
  const directory = temporaryDirectory("org-retro-");
  assert.equal(recordReading({ stateDir: directory, date: report.date, numbers: report.numbers }), "recorded");
  const written = JSON.parse(readFileSync(join(directory, READINGS_FILE), "utf8").trim());
  assert.equal(written.numbers.idleClaimedHours, 120, "the readings file carries it");
});
