/**
 * The thresholds are written as literals in the tests, never as the exported constants: a test built from a constant moves with it, so raising one would leave the test green.
 * The two positive controls replay the record and must trip, since every clear and unknown here is only worth anything because they do.
 * The host file is set before the dynamic imports below, because the tools read it when they are imported.
 * The gate run as a process is in `org-health.e2e.test.ts` and `org-health-incident.e2e.test.ts`, one run each.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import "../fixtures/org-health/scratch-project.ts";
import type { LastMerge } from "./org-health.types.ts";

const { noMergeReading } = await import("../../org-health/thresholds.ts");
const { redPrReading, refusedRowReading, primaryReading } = await import("../../org-health/overdue-readings.ts");
const { forgetActivation, substituteCodeHost } = await import("../../plugins/active.ts");
const { createFakeCodeHost } = await import("../../plugins/fakes/code-host.ts");
const { watchedRows } = await import("../../plugins/fakes/watched-rows.test.support.ts");
const { primaryStandingSince, readLastMergedAt, readLatestMerge } = await import("../../org-health/sweep-readings.ts");
const { CAUSES, JUDGMENT_CAUSES, START_CAUSES } = await import("../../failures/cause-declaration.ts");
const { GH_READS } = await import("../../work-gate/reads/read-memo-and-exit.ts");
const { profileFor } = await import("../../worker-profile.ts");

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const NOW = Date.parse("2026-10-01T12:00:00Z");

afterEach(() => forgetActivation());
const unusedRun = (arguments_: string[]): string => { throw new Error(`the code host answers this, not a gh: ${arguments_.join(" ")}`); };
const pullOf = (number: number, over: object) => ({ number, body: "", headRefName: `agent/p-${number}`, labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-09-30T00:00:00Z", comments: [], ...over });
const mergedPull = (number: number, mergedAt: string) => pullOf(number, { merged: true, mergedAt });
const closedPull = (number: number) => pullOf(number, { closedAt: "2026-09-30T01:00:00Z" });

const WORK = { greenPrs: 1, claimableRows: 0 };
const NO_WORK = { greenPrs: 0, claimableRows: 0 };
const CURRENT = { behind: 0, ahead: 0, dirty: [] as string[] };
const STALE = { behind: 4, ahead: 0, dirty: ["packages/agent-org/src/work-gate.ts"] };

test("no-merge: trips at exactly 3 h since the last merge with work waiting, and not one millisecond under", () => {
  const atThreshold = noMergeReading({ now: NOW, lastMergedAt: NOW - 3 * HOUR_MS, lastMergedIn: null, work: WORK });
  assert.equal(atThreshold.status, "tripped");
  assert.equal(atThreshold.firstTrippedAt, NOW, "first tripped = the last merge plus 3 h, derived rather than remembered");
  assert.equal(noMergeReading({ now: NOW, lastMergedAt: NOW - 3 * HOUR_MS + 1, lastMergedIn: null, work: WORK }).status, "clear");
});

test("no-merge: either kind of work counts (a green PR, a claimable row), and NO work is not a stall -- an empty queue is finished", () => {
  const old = NOW - 5 * HOUR_MS;
  assert.equal(noMergeReading({ now: NOW, lastMergedAt: old, lastMergedIn: null, work: { greenPrs: 0, claimableRows: 2 } }).status, "tripped");
  assert.equal(noMergeReading({ now: NOW, lastMergedAt: old, lastMergedIn: null, work: { greenPrs: 3, claimableRows: 0 } }).status, "tripped");
  assert.equal(noMergeReading({ now: NOW, lastMergedAt: old, lastMergedIn: null, work: NO_WORK }).status, "clear");
});

test("no-merge: a refused read is an UNKNOWN, never a clear -- the merge read, and the work read once the gap is over", () => {
  const noMerge = noMergeReading({ now: NOW, lastMergedAt: null, lastMergedIn: null, work: WORK });
  assert.equal(noMerge.status, "unknown");
  assert.match(noMerge.detail, /last merge could not be read/);
  const noWork = noMergeReading({ now: NOW, lastMergedAt: NOW - 5 * HOUR_MS, lastMergedIn: null, work: null });
  assert.equal(noWork.status, "unknown");
  assert.equal(noMergeReading({ now: NOW, lastMergedAt: NOW - HOUR_MS, lastMergedIn: null, work: null }).status, "clear",
    "inside the window a refused work read cannot matter, so a healthy tick is not turned into an unknown");
});

const redPr = (over: Record<string, unknown> = {}) => ({ number: 2901, owner: "worker-2901", redSince: NOW - 120 * MINUTE_MS, ownerCommentAts: [] as number[], ...over });

test("red-pr: trips at exactly 120 min red with no owner comment since, and not one millisecond under", () => {
  const atThreshold = redPrReading({ now: NOW, redPrs: [redPr()] });
  assert.equal(atThreshold.status, "tripped");
  assert.equal(atThreshold.firstTrippedAt, NOW, "first tripped = when the check went red plus 120 min");
  assert.equal(redPrReading({ now: NOW, redPrs: [redPr({ redSince: NOW - 120 * MINUTE_MS + 1 })] }).status, "clear");
});

test("red-pr: an owner's comment AFTER the red excuses it; one BEFORE it does not; and a comment at the very moment counts", () => {
  assert.equal(redPrReading({ now: NOW, redPrs: [redPr({ ownerCommentAts: [NOW - 30 * MINUTE_MS] })] }).status, "clear");
  assert.equal(redPrReading({ now: NOW, redPrs: [redPr({ ownerCommentAts: [NOW - 121 * MINUTE_MS] })] }).status, "tripped", "it predates the red");
  assert.equal(redPrReading({ now: NOW, redPrs: [redPr({ ownerCommentAts: [NOW - 120 * MINUTE_MS] })] }).status, "clear");
});

test("red-pr: A PR WITH NO OWNER AT ALL IS UNATTENDED, whatever has been said on it", () => {
  const orphan = redPr({ owner: null, ownerCommentAts: [NOW - 5 * MINUTE_MS] });
  const reading = redPrReading({ now: NOW, redPrs: [orphan] });
  assert.equal(reading.status, "tripped");
  assert.match(reading.detail, /#2901 \(red 2 h, NO OWNER\)/);
  assert.equal(redPrReading({ now: NOW, redPrs: [{ ...orphan, owner: "worker-1" }] }).status, "clear", "the same comment excuses a PR that HAS an owner");
});

test("red-pr: a refused PR read, or a red PR with no check time, is an UNKNOWN and not a clear", () => {
  assert.equal(redPrReading({ now: NOW, redPrs: null }).status, "unknown");
  const undated = redPrReading({ now: NOW, redPrs: [redPr({ redSince: null })] });
  assert.equal(undated.status, "unknown");
  assert.match(undated.detail, /1 red PR\(s\) carried no check time/);
  assert.equal(redPrReading({ now: NOW, redPrs: [] }).status, "clear", "no red PR at all is the one genuine clear");
  assert.equal(redPrReading({ now: NOW, redPrs: [redPr({ redSince: null }), redPr({ number: 2902, redSince: NOW - 3 * HOUR_MS })] }).status, "tripped",
    "an undated PR does not hide a dated one that has tripped");
});

/** The refused Ready row `2845` as the refusal counter reads it, after `ticks` ticks. */
const seen = (ticks: number) => ({ "2845": { reason: "--worktree=../wt-2845 ALREADY EXISTS, stamped by `worker-9`", ticks } });

test("refused-row: trips at exactly 75 ticks and not at 74, quoting the refusal and naming the row", () => {
  const at = refusedRowReading({ refusals: seen(75) });
  assert.equal(at.status, "tripped");
  assert.match(at.detail, /1 Ready row\(s\) refused over 75 ticks: 2845 \(75 ticks, about 2\.6 h\): --worktree=\.\.\/wt-2845 ALREADY EXISTS/);
  assert.equal(refusedRowReading({ refusals: seen(74) }).status, "clear");
  assert.equal(refusedRowReading({ refusals: {} }).status, "clear");
});

test("refused-row: the counter is READ, not recounted -- the key does not move as the streak grows, and a refused read is an unknown", () => {
  const key = (ticks: number) => refusedRowReading({ refusals: { "2845": { reason: "r", ticks } } }).discriminator;
  assert.equal(key(75), key(200), "keyed on the rows, because the counter carries ticks and no time");
  assert.equal(key(75), "ready-row-refused@2845");
  assert.notEqual(refusedRowReading({ refusals: { "2845": { reason: "r", ticks: 75 }, "2846": { reason: "r", ticks: 80 } } }).discriminator, key(75), "a second row is a new question");
  assert.equal(refusedRowReading({ refusals: null }).status, "unknown");
});

test("primary: trips at exactly 60 min off origin/main and not one millisecond under; a current primary is clear at any age", () => {
  const since = NOW - 60 * MINUTE_MS;
  const at = primaryReading({ now: NOW, drift: STALE, since });
  assert.equal(at.status, "tripped");
  assert.match(at.detail, /off origin\/main for 60 min \(since 2026-10-01T11:00:00Z\): 4 commit\(s\) behind, 0 ahead, 1 dirty tracked path\(s\)/);
  assert.equal(primaryReading({ now: NOW, drift: STALE, since: since + 1 }).status, "clear");
  assert.equal(primaryReading({ now: NOW, drift: CURRENT, since: NOW - 30 * HOUR_MS }).status, "clear");
});

test("primary: a primary that could not be asked, or an age nothing could read, is an UNKNOWN -- and a stale one says it was not read as clear", () => {
  assert.equal(primaryReading({ now: NOW, drift: null, since: null }).status, "unknown");
  const undated = primaryReading({ now: NOW, drift: STALE, since: null });
  assert.equal(undated.status, "unknown");
  assert.match(undated.detail, /nothing dated how long/);
});

test("primary: the age is the OLDEST of the oldest missing commit and the oldest dirty file, and a failed read is no age", () => {
  const run = (arguments_: string[]) => { assert.ok(arguments_.includes("HEAD..refs/remotes/origin/main")); return "2026-10-01T09:30:00+01:00\n"; };
  const mtimes: Record<string, number> = { "a.mjs": Date.parse("2026-10-01T10:00:00Z"), "b.mjs": Date.parse("2026-10-01T07:00:00Z") };
  assert.equal(primaryStandingSince({ behind: 3, dirty: ["a.mjs", "b.mjs"] }, { root: "/p", run, mtimeOf: (p) => mtimes[p] }), Date.parse("2026-10-01T07:00:00Z"));
  assert.equal(primaryStandingSince({ behind: 3, dirty: [] }, { root: "/p", run, mtimeOf: () => 0 }), Date.parse("2026-10-01T08:30:00Z"));
  assert.equal(primaryStandingSince({ behind: 0, dirty: ["a.mjs"] }, { root: "/p", run: () => { throw new Error("not asked"); }, mtimeOf: (p) => mtimes[p] }),
    Date.parse("2026-10-01T10:00:00Z"), "behind is zero, so git is not asked at all");
  assert.equal(primaryStandingSince({ behind: 3, dirty: [] }, { root: "/p", run: () => { throw new Error("git refused"); }, mtimeOf: () => 0 }), null);
  assert.equal(primaryStandingSince(null, { root: "/p" }), null);
});

test("readLastMergedAt: the latest merged_at, ONE call; a refusal, no merged PR and nonsense are all null -- never a long time ago", () => {
  const { host, calls } = watched();
  host.rowsWorld.reports.health.foreignPulls.set("a11ign/a11ign", [mergedPull(1, "2026-09-30T19:02:50Z"), mergedPull(2, "2026-10-01T07:25:01Z"), mergedPull(3, "2026-10-01T06:00:00Z")]);
  assert.equal(readLastMergedAt(unusedRun, "a11ign/a11ign"), Date.parse("2026-10-01T07:25:01Z"));
  assert.deepEqual(calls.map((call) => [call.op, call.request.repo]), [["lastMergeTextOf", "a11ign/a11ign"]], "ONE call, aimed at the repository");
  host.rowsWorld.reports.health.foreignPulls.set("a/b", [closedPull(4)]);
  assert.equal(readLastMergedAt(unusedRun, "a/b"), null, "no merged PR among the newest-updated");
  host.rowsWorld.reports.health.foreignPulls.set("a/c", [mergedPull(5, "not a date")]);
  assert.equal(readLastMergedAt(unusedRun, "a/c"), null);
  host.rowsWorld.failures.set("lastMergeTextOf", new Error("HTTP 403"));
  assert.equal(readLastMergedAt(unusedRun, "a11ign/a11ign"), null, "CONTROL: the read that answered above, refused, is unknown");
});

const PROJECT_REPO = "a11ign/a11ign";
const TOOL_REPO = "a11ign/agent-org";
function assertRefusedReadIsUnknown(refused: string) {
  const answers = { [PROJECT_REPO]: ago(7 * HOUR_MS), [TOOL_REPO]: ago(7 * HOUR_MS), [refused]: "refused" };
  assert.equal(readLatestMerge(mergesOf(answers).run, [PROJECT_REPO, TOOL_REPO]), null, `${refused} refused`);
  assert.equal(readingOf(null).status, "unknown");
}

/**
 * The fake code host in place holding, per repository, one merged pull request merged at the time given; `"null"` is a repository whose newest-updated pull requests merged none, `"refused"` one the host holds nothing of, which is a refused read.
 * @param byRepository each repository's merge time, or `"null"` or `"refused"`
 */
function mergesOf(byRepository: Record<string, string>) {
  const { host, calls } = watched();
  for (const [repository, at] of Object.entries(byRepository)) {
    if (at !== "refused") host.rowsWorld.reports.health.foreignPulls.set(repository, [at === "null" ? closedPull(1) : mergedPull(1, at)]);
  }
  return { run: unusedRun, calls: () => calls.map((call) => call.request.repo as string) };
}
/** The fake code host with its rows watched, put where core finds it; the `run` the readings are handed is never used by it. */
function watched() {
  const watchedHost = watchedRows(createFakeCodeHost());
  substituteCodeHost(watchedHost.host);
  return { host: watchedHost.host as typeof watchedHost.host & { rowsWorld: ReturnType<typeof createFakeCodeHost>["rowsWorld"] }, calls: watchedHost.calls };
}
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const CLAIMABLE = { greenPrs: 0, claimableRows: 1 };
/**
 * The reading the tick makes of a last merge `readLatestMerge` found: the facts the gate builds, handed to the same decider.
 * @param last the last merge `readLatestMerge` found, or null
 */
const readingOf = (last: LastMerge | null) =>
  noMergeReading({ now: NOW, lastMergedAt: last?.at ?? null, lastMergedIn: last?.repo ?? null, work: CLAIMABLE });

test("#4047: a project merge at T-7h and an atomaut merge at T-10min is a last merge of T-10min, so a claimable row does not trip", () => {
  const merges = mergesOf({ [PROJECT_REPO]: ago(7 * HOUR_MS), [TOOL_REPO]: ago(10 * MINUTE_MS) });
  const last = readLatestMerge(merges.run, [PROJECT_REPO, TOOL_REPO]);
  assert.deepEqual(last, { at: NOW - 10 * MINUTE_MS, repo: TOOL_REPO });
  assert.deepEqual(merges.calls(), [PROJECT_REPO, TOOL_REPO], "ONE call per repository");
  assert.equal(readingOf(last).status, "clear");
});

test("#4047: the reverse order picks the project's merge, and the detail of a trip names the repository of the last merge", () => {
  const last = readLatestMerge(mergesOf({ [PROJECT_REPO]: ago(20 * MINUTE_MS), [TOOL_REPO]: ago(7 * HOUR_MS) }).run, [PROJECT_REPO, TOOL_REPO]);
  assert.deepEqual(last, { at: NOW - 20 * MINUTE_MS, repo: PROJECT_REPO });
  assert.equal(readingOf(last).status, "clear");
  const old = readLatestMerge(mergesOf({ [PROJECT_REPO]: ago(5 * HOUR_MS), [TOOL_REPO]: ago(4 * HOUR_MS) }).run, [PROJECT_REPO, TOOL_REPO]);
  assert.match(readingOf(old).detail, new RegExp(String.raw`\(.* in ${TOOL_REPO}\)`), "the later of the two is named");
  assert.doesNotMatch(noMergeReading({ now: NOW, lastMergedAt: NOW - 4 * HOUR_MS, lastMergedIn: null, work: CLAIMABLE }).detail, / in /, "a caller that names none says none");
});

test("#4047 POSITIVE CONTROL: both repositories' merges older than 3 h with a claimable row still trips", () => {
  const last = readLatestMerge(mergesOf({ [PROJECT_REPO]: ago(7 * HOUR_MS), [TOOL_REPO]: ago(4 * HOUR_MS) }).run, [PROJECT_REPO, TOOL_REPO]);
  const reading = readingOf(last);
  assert.equal(reading.status, "tripped");
  assert.equal(reading.firstTrippedAt, NOW - 4 * HOUR_MS + 3 * HOUR_MS, "the gap runs from the NEWER merge");
});

test("#4047: a refused read of EITHER repository is unknown, never the other's time; a repository with no merged PR is skipped, and none anywhere is unknown", () => {
  const fresh = ago(10 * MINUTE_MS);
  for (const refused of [PROJECT_REPO, TOOL_REPO]) assertRefusedReadIsUnknown(refused);
  assert.equal(readLatestMerge(mergesOf({ [PROJECT_REPO]: "not a date", [TOOL_REPO]: fresh }).run, [PROJECT_REPO, TOOL_REPO]), null, "unparseable is a refusal too");
  assert.deepEqual(readLatestMerge(mergesOf({ [PROJECT_REPO]: "null", [TOOL_REPO]: fresh }).run, [PROJECT_REPO, TOOL_REPO]), { at: NOW - 10 * MINUTE_MS, repo: TOOL_REPO },
    "an empty repository says nothing about the others");
  assert.equal(readLatestMerge(mergesOf({ [PROJECT_REPO]: "null", [TOOL_REPO]: "null" }).run, [PROJECT_REPO, TOOL_REPO]), null);
  assert.equal(readLatestMerge(mergesOf({}).run, []), null, "no repository to ask is no answer");
});

test("`org-health` is declared once: in CAUSES and JUDGMENT_CAUSES, NOT a START cause, with a profile that is not a refusal", () => {
  assert.ok(CAUSES.includes("org-health"));
  assert.ok(JUDGMENT_CAUSES.includes("org-health"), "durable: wake holds it for the judgment window instead of re-asking every twenty minutes");
  assert.ok(!START_CAUSES.includes("org-health"), "it starts no work, and a drain is exactly when an org that is not landing should be told");
  const profile = profileFor("org-health");
  assert.ok("model" in profile, "a refused lookup would carry `refusal`, not a profile");
  assert.equal(profile.model, "sonnet");
  assert.equal(profile.effort, "high");
  assert.ok(GH_READS.unconditional.some((r: string) => r.includes("readLastMergedAt")), "the one new read is counted where reads are counted");
});
