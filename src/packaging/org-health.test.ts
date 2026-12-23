// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure: the four readings are functions of values handed in, the last-merge readings run on the fake code host's pull requests (A11-160, step 8), and the one process test below puts a stub `gh` on PATH under a scratch HOME; nothing here reaches the real one
/**
 * The thresholds are written as literals in the tests, never as the exported constants: a test built from a constant moves with it, so raising one would leave the test green.
 * The two positive controls replay the record and must trip, since every clear and unknown here is only worth anything because they do.
 * The host file is set before the dynamic imports below, because the tools read it when they are imported.
 * The gate-as-a-process tests leave out the flag-without-a-switch order, since it counts what the project under test has not set.
 */
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, chmodSync, readFileSync, readdirSync, cpSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { workGateSource } from "../lib/work-gate-source.ts";
import { blankComments } from "../lib/blank-comments.ts";

const PROJECT_SCRATCH = mkdtempSync(join(tmpdir(), "org-health-project-"));
after(() => rmSync(PROJECT_SCRATCH, { recursive: true, force: true }));
/**
 * The gate reads the project's roster, git and declaration from its working directory, so this copy of the fixture is the working directory of this process and of the gates it spawns. With no `ATOMAUT_HOST` the layout answers a11ign's live checkout, and a change there would change this file's verdict.
 */
const PROJECT = join(PROJECT_SCRATCH, "project");
cpSync(fileURLToPath(new URL("./fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(PROJECT_SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: PROJECT_SCRATCH, binDir: join(PROJECT_SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(PROJECT_SCRATCH, "workers"), leads: join(PROJECT_SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
execFileSync("git", ["init", "--quiet"], { cwd: PROJECT, env: sandboxGitEnv() });
process.chdir(PROJECT);

const { NO_MERGE_HOURS, RED_PR_MINUTES, REFUSED_TICKS, PRIMARY_STALE_MINUTES, SIGNALS, noMergeReading } = await import("../org-health/thresholds.ts");
const { redPrReading, refusedRowReading, primaryReading } = await import("../org-health/overdue-readings.ts");
const { forgetActivation, substituteCodeHost } = await import("../plugins/active.ts");
const { createFakeCodeHost } = await import("../plugins/fakes/code-host.ts");
const { watchedRows } = await import("../plugins/fakes/watched-rows.test.support.ts");
const { primaryStandingSince, readLastMergedAt, readLatestMerge } = await import("../org-health/sweep-readings.ts");
const { orgHealthReadings, orgHealthOrders, orgHealthTick } = await import("../org-health/fleet-build-readings.ts");
const { CAUSES, JUDGMENT_CAUSES, START_CAUSES } = await import("../cause-declaration.ts");
const { GH_READS } = await import("../work-gate/reads/read-memo-and-exit.ts");
const { UNCLAIMABLE_AFTER_TICKS } = await import("../work-gate/causes/rows-claims.ts");
const { decide } = await import("../work-gate/tick/tick-decisions-and-flags.ts");
const { withPrOwners } = await import("../work-gate/pr-owners.ts");
const { redPrFacts } = await import("../work-gate/tick.ts");
const { profileFor } = await import("../worker-profile.ts");

const GATE_ENTRY = fileURLToPath(new URL("../work-gate.ts", import.meta.url));
const STUB_MODE = 0o755;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const NOW = Date.parse("2026-10-01T12:00:00Z");

afterEach(() => forgetActivation());
const unusedRun = (args: string[]): string => { throw new Error(`the code host answers this, not a gh: ${args.join(" ")}`); };
const pullOf = (number: number, over: object) => ({ number, body: "", headRefName: `agent/p-${number}`, labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-09-30T00:00:00Z", comments: [], ...over });
const mergedPull = (number: number, mergedAt: string) => pullOf(number, { merged: true, mergedAt });
const closedPull = (number: number) => pullOf(number, { closedAt: "2026-09-30T01:00:00Z" });

const WORK = { greenPrs: 1, claimableRows: 0 };
const NO_WORK = { greenPrs: 0, claimableRows: 0 };
const CURRENT = { behind: 0, ahead: 0, dirty: [] as string[] };
const STALE = { behind: 4, ahead: 0, dirty: ["packages/agent-org/src/work-gate.ts"] };

type Order = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string };

/**
 * The facts every signal reads, every one CLEAR, so a test names only the one it moves.
 * @param over the facts the test moves, over the clear ones
 */
const quiet = (over: Record<string, unknown> = {}) => ({ now: NOW, lastMergedAt: NOW - HOUR_MS, work: WORK, redPrs: [], refusals: {}, drift: CURRENT, primarySince: null, autoOff: { refusal: null, readAt: NOW }, ...over });


test("the constants are the table's: N = 3 h, M = 120 min, 75 ticks, 60 min, and the refused-row threshold sits above `product-manager`'s", () => {
  assert.equal(NO_MERGE_HOURS, 3);
  assert.equal(RED_PR_MINUTES, 120);
  assert.equal(REFUSED_TICKS, 75);
  assert.equal(PRIMARY_STALE_MINUTES, 60);
  assert.equal(UNCLAIMABLE_AFTER_TICKS, 15, "the 75 is 15 plus one judgment window; if the 15 moves, re-read the row's table");
  assert.ok(REFUSED_TICKS > UNCLAIMABLE_AFTER_TICKS, "ceo is told AFTER product-manager has had its window, never before");
});


test("no-merge: trips at exactly 3 h since the last merge with work waiting, and not one millisecond under", () => {
  const atThreshold = noMergeReading({ now: NOW, lastMergedAt: NOW - 3 * HOUR_MS, work: WORK });
  assert.equal(atThreshold.status, "tripped");
  assert.equal(atThreshold.firstTrippedAt, NOW, "first tripped = the last merge plus 3 h, derived rather than remembered");
  assert.equal(noMergeReading({ now: NOW, lastMergedAt: NOW - 3 * HOUR_MS + 1, work: WORK }).status, "clear");
});

test("no-merge: either kind of work counts (a green PR, a claimable row), and NO work is not a stall -- an empty queue is finished", () => {
  const old = NOW - 5 * HOUR_MS;
  assert.equal(noMergeReading({ now: NOW, lastMergedAt: old, work: { greenPrs: 0, claimableRows: 2 } }).status, "tripped");
  assert.equal(noMergeReading({ now: NOW, lastMergedAt: old, work: { greenPrs: 3, claimableRows: 0 } }).status, "tripped");
  assert.equal(noMergeReading({ now: NOW, lastMergedAt: old, work: NO_WORK }).status, "clear");
});

test("no-merge: a refused read is an UNKNOWN, never a clear -- the merge read, and the work read once the gap is over", () => {
  const noMerge = noMergeReading({ now: NOW, lastMergedAt: null, work: WORK });
  assert.equal(noMerge.status, "unknown");
  assert.match(noMerge.detail, /last merge could not be read/);
  const noWork = noMergeReading({ now: NOW, lastMergedAt: NOW - 5 * HOUR_MS, work: null });
  assert.equal(noWork.status, "unknown");
  assert.equal(noMergeReading({ now: NOW, lastMergedAt: NOW - HOUR_MS, work: null }).status, "clear",
    "inside the window a refused work read cannot matter, so a healthy tick is not turned into an unknown");
});

test("no-merge: the offer names ceo, carries the hours and the first-tripped time, and is keyed on that hour so it HOLDS across ticks", () => {
  const facts = quiet({ lastMergedAt: NOW - 25 * HOUR_MS, work: { greenPrs: 2, claimableRows: 1 } });
  const [order] = orgHealthOrders(orgHealthReadings(facts as never)) as Order[];
  assert.equal(order.session, "ceo");
  assert.equal(order.cause, "org-health");
  assert.match(order.prompt, /`no-merge-while-work-exists` HAS TRIPPED\. 25 h since the last merge/);
  assert.match(order.prompt, /2 green unheld PR\(s\) and 1 claimable Ready row\(s\) exist/);
  assert.match(order.prompt, /It first tripped at 2026-09-30T14:00:00Z/);
  assert.equal(order.discriminator, "no-merge-while-work-exists@2026-09-30T14");
  const later = orgHealthOrders(orgHealthReadings({ ...facts, now: NOW + 7 * MINUTE_MS } as never)) as Order[];
  assert.equal(later[0].causeKey, order.causeKey, "three ticks later: the same key, so wake holds it instead of asking again");
});

test("no-merge: a signal that CLEARS stops being offered", () => {
  const tripped = quiet({ lastMergedAt: NOW - 4 * HOUR_MS });
  assert.equal(orgHealthOrders(orgHealthReadings(tripped as never)).length, 1);
  assert.deepEqual(orgHealthOrders(orgHealthReadings({ ...tripped, lastMergedAt: NOW - 10 * MINUTE_MS } as never)), [], "a merge landed");
  assert.deepEqual(orgHealthOrders(orgHealthReadings({ ...tripped, work: NO_WORK } as never)), [], "the work was done or withdrawn");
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

test("red-pr: ONE order for the set, oldest first and capped at five, keyed on the OLDEST one's trip hour", () => {
  const redPrs = [1, 2, 3, 4, 5, 6, 7].map((n) => redPr({ number: 2900 + n, redSince: NOW - (n + 2) * HOUR_MS }));
  const [order, ...rest] = orgHealthOrders(orgHealthReadings(quiet({ redPrs }) as never)) as Order[];
  assert.equal(rest.length, 0, "one order per tripped signal, however many PRs");
  assert.match(order.prompt, /7 PR\(s\) red over 120 min with no comment from their owner since: #2907 \(red 9 h/);
  assert.match(order.prompt, /, and 2 more/);
  assert.equal(order.discriminator, "red-pr-unattended@2026-10-01T05", "the oldest went red at 03:00 (nine hours before NOW), so it tripped at 05:00");
});


test("refused-row: trips at exactly 75 ticks and not at 74, quoting the refusal and naming the row", () => {
  const seen = (ticks: number) => ({ "2845": { reason: "--worktree=../wt-2845 ALREADY EXISTS, stamped by `worker-9`", ticks } });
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
  const run = (args: string[]) => { assert.ok(args.includes("HEAD..refs/remotes/origin/main")); return "2026-10-01T09:30:00+01:00\n"; };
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
/**
 * The fake code host in place holding, per repository, one merged pull request merged at the time given; `"null"` is a repository whose newest-updated pull requests merged none, `"refused"` one the host holds nothing of, which is a refused read.
 * @param byRepo each repository's merge time, or `"null"` or `"refused"`
 */
function mergesOf(byRepo: Record<string, string>) {
  const { host, calls } = watched();
  for (const [repo, at] of Object.entries(byRepo)) {
    if (at !== "refused") host.rowsWorld.reports.health.foreignPulls.set(repo, [at === "null" ? closedPull(1) : mergedPull(1, at)]);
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
const readingOf = (last: { at: number, repo: string } | null) =>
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
  assert.match(readingOf(old).detail, new RegExp(`\\(.* in ${TOOL_REPO}\\)`), "the later of the two is named");
  assert.doesNotMatch(noMergeReading({ now: NOW, lastMergedAt: NOW - 4 * HOUR_MS, work: CLAIMABLE }).detail, / in /, "a caller that names none says none");
});

test("#4047 POSITIVE CONTROL: both repositories' merges older than 3 h with a claimable row still trips", () => {
  const last = readLatestMerge(mergesOf({ [PROJECT_REPO]: ago(7 * HOUR_MS), [TOOL_REPO]: ago(4 * HOUR_MS) }).run, [PROJECT_REPO, TOOL_REPO]);
  const reading = readingOf(last);
  assert.equal(reading.status, "tripped");
  assert.equal(reading.firstTrippedAt, NOW - 4 * HOUR_MS + 3 * HOUR_MS, "the gap runs from the NEWER merge");
});

test("#4047: a refused read of EITHER repository is unknown, never the other's time; a repository with no merged PR is skipped, and none anywhere is unknown", () => {
  const fresh = ago(10 * MINUTE_MS);
  for (const refused of [PROJECT_REPO, TOOL_REPO]) {
    const answers = { [PROJECT_REPO]: ago(7 * HOUR_MS), [TOOL_REPO]: ago(7 * HOUR_MS), [refused]: "refused" };
    assert.equal(readLatestMerge(mergesOf(answers).run, [PROJECT_REPO, TOOL_REPO]), null, `${refused} refused`);
    assert.equal(readingOf(null).status, "unknown");
  }
  assert.equal(readLatestMerge(mergesOf({ [PROJECT_REPO]: "not a date", [TOOL_REPO]: fresh }).run, [PROJECT_REPO, TOOL_REPO]), null, "unparseable is a refusal too");
  assert.deepEqual(readLatestMerge(mergesOf({ [PROJECT_REPO]: "null", [TOOL_REPO]: fresh }).run, [PROJECT_REPO, TOOL_REPO]), { at: NOW - 10 * MINUTE_MS, repo: TOOL_REPO },
    "an empty repository says nothing about the others");
  assert.equal(readLatestMerge(mergesOf({ [PROJECT_REPO]: "null", [TOOL_REPO]: "null" }).run, [PROJECT_REPO, TOOL_REPO]), null);
  assert.equal(readLatestMerge(mergesOf({}).run, []), null, "no repository to ask is no answer");
});

test("#4047: the tick's default reads every declared code repository through readLatestMerge, and hands its repository on", () => {
  const source = workGateSource();
  assert.match(source, /lastMergedAt = \(\) => readLatestMerge\(defaultRun, mergeRepositories\(\)\)/);
  assert.match(source, /\.\.\.lastMerge\(lastMergedAt\(\)\)/);
});


test("two tripped signals are TWO orders, each carrying the other, and unknowns and clears emit nothing", () => {
  const facts = quiet({ lastMergedAt: NOW - 4 * HOUR_MS, drift: STALE, primarySince: NOW - 5 * HOUR_MS, refusals: null });
  const readings = orgHealthReadings(facts as never);
  assert.deepEqual(readings.map((r) => [r.signal, r.status]), [["no-merge-while-work-exists", "tripped"], ["red-pr-unattended", "clear"],
    ["ready-row-refused", "unknown"], ["primary-not-at-main", "tripped"], ["fleet-auto-off-refusing", "clear"]]);
  const orders = orgHealthOrders(readings) as Order[];
  assert.deepEqual(orders.map((o) => o.subject), ["no-merge-while-work-exists", "primary-not-at-main"]);
  assert.match(orders[0].prompt, /ALSO TRIPPED \(1\): primary-not-at-main\./);
  assert.match(orders[1].prompt, /ALSO TRIPPED \(1\): no-merge-while-work-exists\./);
});

test("the tick SAYS each unknown on stderr and does not say a tripped signal; it never throws", () => {
  const said: string[] = [];
  const orders = orgHealthTick(quiet({ lastMergedAt: null, refusals: null, drift: null }) as never, { readRefusals: () => [], log: (line) => said.push(line) });
  assert.deepEqual(orders, [], "three unknowns and one clear: nothing to offer");
  assert.equal(said.length, 3);
  assert.match(said.join(""), /org-health: no-merge-while-work-exists UNKNOWN -- the last merge could not be read.*not read as clear/);
  const tripped: string[] = [];
  assert.equal(orgHealthTick(quiet({ lastMergedAt: NOW - 4 * HOUR_MS }) as never, { readRefusals: () => [], log: (line) => tripped.push(line) }).length, 1);
  assert.deepEqual(tripped, [], "a tripped signal's report is its order: a line written every tick would be offered by repeating-lines as a fault");
  const broke: string[] = [];
  assert.deepEqual(orgHealthTick(quiet({ redPrs: [null] }) as never, { readRefusals: () => [], log: (line) => broke.push(line) }), []);
  assert.match(broke.join(""), /org-health: could not run/);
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


/**
 * The latest merge of the list as the last-merge reading reads it: the list is the repository's pull requests on the fake code host, the closed unmerged one among them.
 * @param list the repository's pull requests, as the fake code host holds them
 */
const lastMergedAtOf = (list: { number: number; merged_at: string | null }[]) => {
  const { host } = watched();
  host.rowsWorld.reports.health.foreignPulls.set("a11ign/a11ign", list.map((p) => (p.merged_at === null ? closedPull(p.number) : mergedPull(p.number, p.merged_at))));
  return readLastMergedAt(unusedRun, "a11ign/a11ign");
};

/**
 * The pull requests merged around the 2026-10-01 idle window, newest-updated first as the list returned them, plus one closed unmerged.
 */
const MERGES_AROUND_THE_IDLE_WINDOW = [
  { number: 2844, merged_at: "2026-10-01T07:25:01Z" }, { number: 2843, merged_at: "2026-10-01T07:31:41Z" },
  { number: 2839, merged_at: "2026-09-30T19:02:50Z" }, { number: 2838, merged_at: "2026-09-30T18:10:16Z" }, { number: 2837, merged_at: null },
];

test("POSITIVE CONTROL: at 05:30Z on 2026-10-01 the merge list says 10 h since #2839, a green PR waits, and the gap is OFFERED to ceo", () => {
  const before = MERGES_AROUND_THE_IDLE_WINDOW.filter((p) => p.merged_at === null || p.merged_at < "2026-10-01T05:30:00Z");
  const lastMergedAt = lastMergedAtOf(before);
  assert.equal(lastMergedAt, Date.parse("2026-09-30T19:02:50Z"));
  const orders = orgHealthTick({ ...quiet(), now: Date.parse("2026-10-01T05:30:00Z"), lastMergedAt, work: WORK } as never, { readRefusals: () => [], log: () => undefined }) as Order[];
  assert.equal(orders.length, 1);
  assert.equal(orders[0].session, "ceo");
  assert.match(orders[0].prompt, /10 h since the last merge \(2026-09-30T19:02:50Z\); 1 green unheld PR\(s\)/);
  assert.match(orders[0].prompt, /It first tripped at 2026-09-30T22:02:50Z/, "three hours after #2839");
  const after = lastMergedAtOf(MERGES_AROUND_THE_IDLE_WINDOW);
  assert.deepEqual(orgHealthTick({ ...quiet(), now: Date.parse("2026-10-01T07:40:00Z"), lastMergedAt: after, work: WORK } as never, { readRefusals: () => [], log: () => undefined }), [],
    "the control: the same org after #2843 landed is healthy and is not offered");
});

const ROWS = [{ number: 11, labels: [{ name: "in-progress" }, { name: "session:worker-11" }] }];
const redHead = { number: 2880, headRefOid: "24b0e94f00000000", isDraft: false, headRefName: "agent/some-slug", labels: [], closingIssuesReferences: [],
  author: { login: "a11ign-ai-workers" },
  statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-10-01T14:05:00Z", completedAt: "2026-10-01T14:40:00Z" }] };

test("POSITIVE CONTROL: the #2880 shape, a red PR NO SESSION CAN BE NAMED FOR that its own account has commented on, is OFFERED once it is 120 min red", () => {
  const prs = withPrOwners([{ ...redHead, comments: [{ author: { login: "a11ign-ai-workers" }, createdAt: "2026-10-01T15:00:00Z" }] }], ROWS, () => null);
  const decided = decide({ prs, readyRows: [], openRows: ROWS });
  assert.equal(decided.find((o: Order) => o.cause === "pr-checks-failing")!.session, "ceo", "the precondition: nobody could be named");
  const facts = redPrFacts(prs, decided);
  assert.deepEqual(facts, [{ number: 2880, owner: null, redSince: Date.parse("2026-10-01T14:40:00Z"), ownerCommentAts: [Date.parse("2026-10-01T15:00:00Z")] }],
    "red since the FIRST failing check FINISHED, when the first order was given");
  const at = (iso: string) => (orgHealthOrders(orgHealthReadings(quiet({ now: Date.parse(iso), lastMergedAt: Date.parse(iso) - HOUR_MS, redPrs: facts }) as never)) as Order[]);
  assert.equal(at("2026-10-01T16:39:59Z").length, 0, "119 min 59 s");
  const [order] = at("2026-10-01T16:40:00Z");
  assert.match(order.prompt, /#2880 \(red 2 h, NO OWNER\)/);
  assert.equal(order.discriminator, "red-pr-unattended@2026-10-01T16");
});

test("redPrFacts consumes the orders `pr-checks-failing` gave: a PR whose red the gate excuses is not listed, an owned one carries its session and ONLY its own account's comments", () => {
  const owned = { ...redHead, number: 2881, labels: [{ name: "session:worker-7" }], comments: [{ author: { login: "a11ign-ai-workers" }, createdAt: "2026-10-01T15:00:00Z" },
    { author: { login: "reviewer-9" }, createdAt: "2026-10-01T15:30:00Z" }, { author: { login: "a11ign-ai-workers" }, createdAt: "garbage" }] };
  const green = { ...redHead, number: 2882, statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }] };
  const prs = withPrOwners([owned, green], ROWS, () => null);
  const decided = decide({ prs, readyRows: [], openRows: ROWS });
  assert.deepEqual(redPrFacts(prs, decided), [{ number: 2881, owner: "worker-7", redSince: Date.parse("2026-10-01T14:40:00Z"),
    ownerCommentAts: [Date.parse("2026-10-01T15:00:00Z")] }]);
  assert.deepEqual(redPrFacts(prs, []), [], "no pr-checks-failing order, no listing: the exclusions are the order's, not a second copy here");
});


const rollupCheck = (name: string, conclusion: string, completedAt: string) => ({ name, status: "COMPLETED", conclusion, startedAt: completedAt, completedAt });
const HOLD_RED = [rollupCheck("deliberateRefusals", "FAILURE", "2026-10-01T18:27:00Z"), rollupCheck("gate", "FAILURE", "2026-10-01T18:30:00Z")];
/**
 * An owned PR (`session:worker-7`) that `ceo` holds, with the hold's own red checks.
 * @param extra the checks added beside the hold's red
 * @param over the fields that replace the PR's defaults
 */
const heldByCeo = (extra: unknown[] = [], over: Record<string, unknown> = {}) => ({ ...redHead, number: 2883, labels: [{ name: "session:worker-7" }, { name: "hold:ceo" }],
  statusCheckRollup: [...HOLD_RED, ...extra], ...over });

/**
 * The facts the gate builds for `org-health`, and whether the signal is OFFERED three hours after the first red.
 * @param pr the pull request, as the gate reads it
 */
function offeredFor(pr: object) {
  const prs = withPrOwners([pr], ROWS, () => null);
  const decided = decide({ prs, readyRows: [], openRows: ROWS });
  const facts = redPrFacts(prs, decided);
  const now = Date.parse("2026-10-01T21:45:00Z");
  const orders = orgHealthOrders(orgHealthReadings(quiet({ now, lastMergedAt: now - HOUR_MS, redPrs: facts }) as never)) as Order[];
  return { ordered: decided.some((o: Order) => o.cause === "pr-checks-failing"), facts, orders };
}

test("#2956/#2993 PRECONDITION: a PR held by `ceo` and owned by a worker is NOT ordered by `pr-checks-failing` while only the hold is red, and IS once a real job is -- org-health's decider is asked on its own", () => {
  assert.equal(offeredFor(heldByCeo()).ordered, false, "the hold's own red is an answer, whoever placed it");
  assert.equal(offeredFor(heldByCeo([rollupCheck("ts / run", "FAILURE", "2026-10-01T19:00:00Z")])).ordered, true, "a real red under the same hold still orders its owner");
});

test("#2956: org-health does NOT offer a held PR whose only red is the hold's; it DOES offer a held PR with a REAL red, dated by THAT check; and still a PR with no owner", () => {
  const held = offeredFor(heldByCeo());
  assert.deepEqual(held.facts, [], "not even LISTED: listed with no time it would be an UNKNOWN said on stderr every tick, a repeating line about a decision");
  assert.deepEqual(held.orders, [], "the hold's deliberateRefusals + gate: a decision, not a breakage");
  const real = offeredFor(heldByCeo([rollupCheck("ts / run", "FAILURE", "2026-10-01T19:00:00Z")]));
  assert.equal(real.facts[0].redSince, Date.parse("2026-10-01T19:00:00Z"), "red since the REAL check, not the hold's gate at 18:30");
  assert.match(real.orders[0].prompt, /#2883 \(red 3 h, owner worker-7\)/);
  const ownerless = offeredFor({ ...redHead, number: 2880, statusCheckRollup: [rollupCheck("gate", "FAILURE", "2026-10-01T18:00:00Z")] });
  assert.match(ownerless.orders[0].prompt, /#2880 \(red 4 h, NO OWNER\)/, "the #2936 control, unchanged");
});


const ATOMAUT_SRC = fileURLToPath(new URL("../", import.meta.url));
/** The decider, which defines red and so cannot be asked to import itself -- excluded in CODE, with the reason beside it. */
const SELF = "red-pr.ts";
/**
 * Modules that read the rollup and decide something that is NOT "how many PRs are red, or for how long", each with the reason. SHRINK-ONLY:
 * the ceiling is today's length, a stale entry fails below, and a module that starts counting red PRs belongs on `isBrokenRed`, not here.
 */
const EXEMPT: Record<string, string> = {
  "merge-queue.ts": "decides whether ONE queued PR may merge from its required checks; counts and ages nothing",
  "ticket-mode/ci-wait.ts": "names `statusCheckRollup` among the `gh pr view --json` fields that make a command a read of CI, so the Bash hook can refuse a pause before it (HEY-46); it judges a command's text, reads no rollup and counts no red PR",
  "queue-stalled.ts": "reads the gate verdict of an ARMED PR to tell a stalled queue from a slow one",
  "work-gate/pr-state.ts": "the gate's own settled-green / still-running reading of a rollup (`checksSettledGreen`, `blockingChecks`): it asks whether checks have SETTLED, and counts and ages no red PR (a11ign#5152: it was one file with `redPrFacts`, which imports the decider)",
  "work-gate/reads/read-memo-and-exit.ts": "names `statusCheckRollup` in the `gh pr list --json` field list and marks `checksPending` from it; reads no verdict (a11ign#5152)",
  "work-gate/causes/pr-reviews.ts": "narrows a rollup to the newest run per name to tell a PR that is still RUNNING from one that is settled, for the review-blocked order; counts no red (a11ign#5152)",
  "work-gate/causes/org-health-github-incident.ts": "reads a FAILED job's own conclusion to tell a runner that never started from a red check; it names one job's failure, not how many PRs are red (a11ign#5152)",
  "work-gate/pr-orders.ts": "the order assembly that calls the red-only logic: who is asked, not how many are red (`HOLD_RED_JOBS` is pinned equal to red-pr.ts's in org-retro.test.ts)",
  "work-gate/pr-orders/pr-gate-readings.ts": "the order logic (`redOnlyFromAHold` asks `isHeldRed`, #2993; the rest is who is asked, not how many are red), `HOLD_RED_JOBS` pinned equal to red-pr.ts's in org-retro.test.ts",
  "ticket-mode/reviewer-gate/verdict-orders.ts": "the settled-green and blocking-checks readings the reviewer's gate takes, moved out of `work-gate/pr-state.ts` and `work-gate/pr-orders.ts` (HEY-91): they ask whether checks have SETTLED and word a reviewer's order, and count and age no red PR",
  "org-health/board-truth-and-access-readings.ts": "its `CirclePr` type names the rollup field so the circle reader can carry it; it reads no verdict and counts no red PR",
  "org-retro/retro-window-and-journal-patterns.ts": "`checksPendingOf` asks whether a PR's checks are still RUNNING from its newest run per name; it counts no red PR",
  "plugins/contracts/code-host-rows.ts": "its `QueuePull` type names the rollup field so the merge queue's dispatcher (`merge-queue.ts`, exempt above) can read it off the code host's open pull requests; it reads no verdict and counts no red PR (A11-160)",
  "plugins/fakes/code-host-rows.ts": "the fake world's pull request carries the rollup a test seeded (`rollup`, typed as `QueuePull[\"statusCheckRollup\"]`) for the merge queue's dispatcher; it reads no verdict and counts no red PR (A11-160)",
  "plugins/fakes/code-host-messaging.ts": "the fake code host hands the messaging reads of the open pull requests the rollup a test seeded (`statusCheckRollup: pull.rollup`); it reads no verdict and counts no red PR (A11-160, step 8)",
  "plugins/fakes/code-host-merge.ts": "the fake code host hands the dispatcher the rollup a test seeded on a pull request (`QueuePull.statusCheckRollup`); it reads no verdict and counts no red PR (A11-160)",
  "work-gate/tick/tick-decisions-and-flags.ts": "hands the newest run per name to the shadow guards' job selectors (`guardSweepJobOf`, `ownedPathsJobOf`, `acceptanceJobOf`); it decides no red count",
};
const EXEMPT_CEILING = 17;

/** What makes a module a reader of red: the rollup itself, a red conclusion spelt out, or the decider's own vocabulary. */
const READS_RED = /\bstatusCheckRollup\b|["'](?:FAILURE|TIMED_OUT|STARTUP_FAILURE)["']|\b(?:redChecks|brokenChecks|isBrokenRed)\b/;
/** `brokenChecks` IS the decider (`isBrokenRed` is its `.length > 0`), so importing either is asking `red-pr.ts` rather than re-deciding. */
const IMPORTS_DECIDER = /import\s*\{[^}]*\b(?:isBrokenRed|brokenChecks)\b[^}]*\}\s*from\s*["'][^"']*red-pr\.ts["']/;

/**
 * `null` when the module is not a reader of red or is on the decider; otherwise WHY it is an offender.
 * @param file the module's path in the tree
 * @param source the module's text
 */
function redOffence(file: string, source: string): string | null {
  const code = blankComments(source);
  if (!READS_RED.test(code) || IMPORTS_DECIDER.test(code) || file in EXEMPT) return null;
  return `${file} reads red state and neither imports isBrokenRed from red-pr.ts nor is exempt with a reason`;
}

/**
 * Every atomaut module outside the tests, with its source. A module split into a directory of its own is in the population through any of its files.
 */
function agentOrgModules(): { file: string; source: string }[] {
  const listed = readdirSync(ATOMAUT_SRC, { recursive: true, encoding: "utf8" }).filter((f) => /\.(mjs|ts)$/.test(f) && !f.includes("node_modules"));
  return listed.filter((f) => !/\.test\.(mjs|ts)$/.test(f) && f !== SELF).map((file) => ({ file, source: readFileSync(join(ATOMAUT_SRC, file), "utf8") }));
}

test("#2956 ONE DECIDER: every atomaut module that reads red PR state imports `isBrokenRed` or is exempt WITH A REASON; the exemptions only shrink", () => {
  const modules = agentOrgModules();
  const readers = modules.filter((m) => READS_RED.test(blankComments(m.source))).map((m) => m.file);
  for (const control of ["org-retro.ts", "org-health.ts"]) {
    const stem = control.replace(/\.ts$/, "");
    assert.ok(readers.some((file) => file === control || file.startsWith(`${stem}/`)), `POSITIVE CONTROL: ${control} must be in the scanned population (${readers.join(", ")})`);
  }
  assert.deepEqual(modules.flatMap((m) => redOffence(m.file, m.source) ?? []), []);
  assert.deepEqual(Object.keys(EXEMPT).filter((f) => !readers.includes(f)), [], "a stale exemption: that module no longer reads red state, so remove the entry");
  assert.ok(Object.values(EXEMPT).every((why) => why.length > 20), "every exemption names its reason");
  assert.ok(Object.keys(EXEMPT).length <= EXEMPT_CEILING, `the exemption list may shrink, never grow: ${EXEMPT_CEILING}`);
});

test("#2956 ONE DECIDER, both directions: a fixture module with its own FAILURE set is an offender, and the same module importing the decider is not", () => {
  const own = `const RED = new Set(["FAILURE", "TIMED_OUT"]);\nexport const count = (prs) => prs.filter((p) => p.statusCheckRollup.some((c) => RED.has(c.conclusion))).length;\n`;
  assert.match(redOffence("fixture-own-set.mjs", own) ?? "", /fixture-own-set\.mjs reads red state/);
  const comment = `// statusCheckRollup is read by org-health, "FAILURE" is its conclusion\nexport const x = 1;\n`;
  assert.equal(redOffence("fixture-comment-only.mjs", comment), null, "a comment that NAMES the rollup does not enlist the file");
  const decided = `import { isBrokenRed } from "./red-pr.ts";\nexport const count = (prs) => prs.filter(isBrokenRed).length; // statusCheckRollup\n`;
  assert.equal(redOffence("fixture-decided.mjs", decided), null, "the remedy, applied, stops the complaint");
  const afterAGlob = `// see agent/*\n${own}/* the closer */\n`;
  assert.match(redOffence("fixture-glob.mjs", afterAGlob) ?? "", /reads red state/, "a block opener inside a line comment hides no code (HEY-81)");
});


const STATUS_COMPONENTS = (status: string) => ["Actions", "API Requests", "Git Operations"].map((name) => ({ name, status }));
const STATUS_SUMMARIES = {
  operational: { components: STATUS_COMPONENTS("operational"), incidents: [] },
  incident: { components: STATUS_COMPONENTS("degraded_performance"),
    incidents: [{ id: "stubincident01", name: "Incident with Actions, Pull Requests and Issues", status: "investigating", components: STATUS_COMPONENTS("degraded_performance") }] },
};

const ordersOf = (ran: ReturnType<typeof gateAsAProcess>) => ran.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Order);

/**
 * The real gate with a stub `gh` that answers the two list reads with `[]` and refuses every other call, no journal, and githubstatus.com answering `status`. The gate's one HTTP call is stubbed because it asks githubstatus.com once a tick from a child `node -e` with no URL argument; `NODE_OPTIONS=--import` preloads the stub into the gate and the worker beneath it, so the test says the same thing during a GitHub incident as outside one.
 * @param status the githubstatus.com answer the stub gives
 */
function gateAsAProcess(status: keyof typeof STATUS_SUMMARIES = "operational") {
  const dir = mkdtempSync(join(tmpdir(), "org-health-gate-"));
  try {
    writeFileSync(join(dir, "gh"), "#!/bin/sh\ncase \"$*\" in\n  \"pr list\"*|\"issue list\"*) printf '%s' '[]' ;;\n  *) exit 1 ;;\nesac\n");
    writeFileSync(join(dir, "journalctl"), "#!/bin/sh\nexit 1\n");
    chmodSync(join(dir, "gh"), STUB_MODE);
    chmodSync(join(dir, "journalctl"), STUB_MODE);
    const stub = join(dir, "github-status-stub.mjs");
    writeFileSync(stub, "const summary = " + JSON.stringify(STATUS_SUMMARIES[status]) + ";\n"
      + "globalThis.fetch = async () => new Response(JSON.stringify(summary), { status: 200, headers: { \"content-type\": \"application/json\" } });\n");
    const nodeOptions = [process.env.NODE_OPTIONS, "--import=" + pathToFileURL(stub).href].filter(Boolean).join(" ");
    return spawnSync(process.execPath, [GATE_ENTRY], { encoding: "utf8", env: { ...process.env, HOME: dir, PATH: `${dir}:${process.env.PATH ?? ""}`, NODE_OPTIONS: nodeOptions } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("THE GATE AS A PROCESS runs the question: a refused merge read is said on stderr as an UNKNOWN, and is not offered as a stall", () => {
  const ran = gateAsAProcess("operational");
  assert.match(ran.stderr, /org-health: no-merge-while-work-exists UNKNOWN -- the last merge could not be read/, ran.stderr);
  assert.match(ran.stderr, /github-status: operational/, "POSITIVE CONTROL: the stub reached the gate's status call, so the live page was not what was read\n" + ran.stderr);
  assert.deepEqual(ordersOf(ran).filter((o) => o.cause === "org-health" && o.subject !== SIGNALS.FLAG_WITHOUT_SWITCH), [], "a refusal is not evidence of a stall");
  assert.deepEqual(SIGNALS.NO_MERGE, "no-merge-while-work-exists");
});

test("THE GATE AS A PROCESS, agent-org#1178: a GitHub incident IS offered as its own order, and it is the only org-health order a refused merge read leaves", () => {
  const ran = gateAsAProcess("incident");
  assert.match(ran.stderr, /GITHUB INCIDENT: Incident with Actions, Pull Requests and Issues/, ran.stderr);
  const offered = ordersOf(ran).filter((o) => o.cause === "org-health" && o.subject !== SIGNALS.FLAG_WITHOUT_SWITCH);
  assert.deepEqual(offered.map((o) => o.subject), ["github-incident"], "the incident is offered, and the refusal still is not a stall");
  assert.equal(offered[0].causeKey, "ceo/org-health/github-incident/stubincident01");
});

