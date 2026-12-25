// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- no real `gh` is reached: the report issue's comments, the close sweep and the trunk sweep run against the fake code host's world (A11-160, step 9)
/**
 * Each clock job's second actor must find the work done and do nothing.
 * The fake gate gives a tip its check run as soon as it is dispatched, as the real dispatch does within seconds.
 * The workflow is checked for properties that workflow-paths.ts does not check, since that file only checks that the paths it names exist.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { findingKey, isAlreadyReported, isOutsideNightlyOn, JOBS, OUTSIDE_NIGHTLY_FLAG, RECENT_MINUTES, runJobs } from "./outside-nightly.ts";
import type { CommentRowReads, Dependencies, IssueComment, IssueWorldOptions, MergedRowSpec, NightlyWorkflow, Reads, RestoreConsole } from "./outside-nightly.types.ts";
import { closeOnePr } from "../close-rows-sweep.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import type { CommentRead } from "../plugins/contracts/code-host-rows.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import { sweepTrunk } from "../trunk/trunk-sweep.ts";
import type { VerifyEffects } from "../verify-row.types.ts";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const made: string[] = [];
const scratch = (name: string) => {
  const directory = mkdtempSync(join(tmpdir(), `outside-nightly-${name}-`));
  made.push(directory);
  return directory;
};
after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }); });
afterEach(() => forgetActivation());

/** A project directory whose `.agent-org/decisions.json` is `text` (absent when `undefined`). */
function project(text: string | undefined) {
  const directory = scratch("project");
  if (text !== undefined) {
    mkdirSync(join(directory, ".agent-org"));
    writeFileSync(join(directory, ".agent-org", "decisions.json"), text);
  }
  return directory;
}
const diagnostics = () => {
  const lines: string[] = [];
  return { lines, diagnostic: (line: string) => { lines.push(line); }, state: {} as never };
};

test("1. the flag: absent file, absent key and `false` are OFF; `true` is ON; an unusable file is OFF and says which file", () => {
  assert.equal(OUTSIDE_NIGHTLY_FLAG, "outside.nightly");
  assert.equal(isOutsideNightlyOn(project(undefined), diagnostics()), false, "no decisions.json at all");
  assert.equal(isOutsideNightlyOn(project('{ "model-routing": true }'), diagnostics()), false, "the file's other keys do not turn it on");
  assert.equal(isOutsideNightlyOn(project('{ "outside.nightly": false }'), diagnostics()), false);
  const bad = diagnostics();
  assert.equal(isOutsideNightlyOn(project('{ "outside.nightly": "yes" }'), bad), false, "a value that is not a boolean turns everything off");
  assert.equal(bad.lines.length, 1, "and says so once");
  assert.equal(isOutsideNightlyOn(project('{ "model-routing": true, "outside.nightly": true }'), diagnostics()), true, "POSITIVE CONTROL: the reader does return true");
});

test("2. a finding is the same finding an hour later, and a different finding is not", () => {
  const first = "MAIN IS RED for 3h since 2026-10-16T08:00:00Z -- test x failed";
  assert.equal(findingKey("MAIN IS RED for at least 4h since at least 2026-10-16T08:00:00Z"), "MAIN IS RED for Nh since at least 2026-10-16T08:00:00Z");
  assert.equal(isAlreadyReported(first, ["MAIN IS RED for 4h since 2026-10-16T08:00:00Z -- test x failed\n"]), true, "the hour moved, the red main did not");
  assert.equal(isAlreadyReported(first, ["MAIN IS RED for 4h since 2026-10-16T09:00:00Z -- test x failed"]), false, "a different red since is a different finding");
  assert.equal(isAlreadyReported(first, []), false, "POSITIVE CONTROL: nothing said yet is not said");
});

const REPORT_ISSUE = 928;
/**
 * The gh a caller hands the code host: the fake acts on its own state and never runs it, so anything that does fails the case.
 * @param arguments_ the gh arguments
 */
const noGh: Dependencies["gh"] = (arguments_) => { throw new Error(`no gh expected, got ${arguments_.join(" ")}`); };
function assertBlindWatchPosts(reads: Reads): void {
  const blind = issue928([{ at: Date.UTC(2026, 9, 16, 11, 40), body: RED }], { reads });
  assert.equal(runJobs(["watch"], AS_WATCH, blind.deps(1, RED)), 0);
  assert.equal(blind.posted.length, 1, "not knowing is not 'already said'");
  assert.match(blind.said.join("\n"), /could not read #928's recent comments/);
}

function assertMalformedWatchPosts(answer: unknown[]): void {
  const world = issue928([], { reads: { malformed: answer } });
  assert.equal(runJobs(["watch"], AS_WATCH, world.deps(1, RED)), 0, JSON.stringify(answer));
  assert.deepEqual(world.posted, [RED], `not knowing is not 'already said': ${JSON.stringify(answer)}`);
  assert.match(world.said.join("\n"), /could not read #928's recent comments/, JSON.stringify(answer));
}

/**
 * A report issue as a list of comments with the time each was written, in the fake code host's world.
 * A code host that cannot be asked answers null, which is never "no comment".
 * @param comments the comments to put on the report issue, or on another row when `issue` is given
 * @param options the refusal and read choices, both optional
 * @param options.postFails whether the code host refuses the post
 * @param options.reads how the comments are read: refused, malformed, or through the caller's own gh
 */
function issue928(comments: IssueComment[], { postFails = false, reads }: IssueWorldOptions = {}) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = "o/r";
  let clock = Date.UTC(2026, 9, 16, 11, 52);
  world.now = () => clock;
  const rowOf = (number: number) => world.rows.get(number) ?? world.rows.set(number, fakeRow(world, number)).get(number)!;
  rowOf(REPORT_ISSUE);
  for (const { at, body, issue = REPORT_ISSUE } of comments) rowOf(issue).comments.push({ id: world.nextCommentId++, body, createdAt: new Date(at).toISOString() });
  const before = rowOf(REPORT_ISSUE).comments.length;
  if (postFails) world.failures.set("commentOnIssue", new Error("HTTP 403"));
  substituteCodeHost({ ...host, rows: { ...host.rows!, ...commentReadsOf(reads) } });
  const said: string[] = [];
  const advance = (minutes: number) => { clock += minutes * 60_000; };
  const gh: Dependencies["gh"] = reads !== undefined && "ghPrints" in reads ? reads.ghPrints : noGh;
  const dependencies = (code: number, output: string): Dependencies => ({ run: () => ({ code, output }), gh, now: () => clock, print: (line) => { said.push(line); } });
  return { get posted(): string[] { return rowOf(REPORT_ISSUE).comments.slice(before).map((comment) => comment.body); }, said, advance, deps: dependencies };
}
/**
 * The comment reads the fake code host gives the test: none when nothing is asked of it, refused, malformed, or through the caller's own gh.
 * @param reads how the comments are read
 */
function commentReadsOf(reads: Reads | undefined): CommentRowReads {
  if (reads === undefined) return {};
  if ("couldNotAsk" in reads) return { commentsSince: () => null };
  if ("malformed" in reads) return { commentsSince: () => reads.malformed as CommentRead[] };
  return { commentsSince: ({ run }) => run(["fake-comments-since"]) as CommentRead[] | null };
}
const RED = "MAIN IS RED for 3h since 2026-10-16T08:52:00Z -- a test failed\n";
const AS_WATCH = { repo: "o/r", reportIssue: 928 };

test("3. watch: a quiet org-watch posts nothing; a finding is posted once, and the pair does not post it twice", () => {
  const quiet = issue928([]);
  assert.equal(runJobs(["watch"], AS_WATCH, quiet.deps(0, "")), 0);
  assert.deepEqual(quiet.posted, [], "exit 0 is silence");

  const world = issue928([]);
  assert.equal(runJobs(["watch"], AS_WATCH, world.deps(1, RED)), 0);
  assert.deepEqual(world.posted, [RED], "POSITIVE CONTROL: the first actor posted the finding");
  world.advance(15);
  const anHourLater = RED.replace("3h", "4h");
  assert.equal(runJobs(["watch"], AS_WATCH, world.deps(1, anHourLater)), 0);
  assert.equal(world.posted.length, 1, "the second actor, fifteen minutes later with the hour turned over, found it said and posted nothing");
  assert.match(world.said.join("\n"), /already carries this finding/);
});

test("4. watch: the project's job being the first actor is the same as the home being: a comment the home did not write counts, and one older than the window does not", () => {
  const theirs = issue928([{ at: Date.UTC(2026, 9, 16, 11, 37), body: RED }]);
  runJobs(["watch"], AS_WATCH, theirs.deps(1, RED));
  assert.deepEqual(theirs.posted, [], "the :37 comment is the first actor's");

  const stale = issue928([{ at: Date.UTC(2026, 9, 16, 11, 52) - (RECENT_MINUTES + 10) * 60_000, body: RED }]);
  runJobs(["watch"], AS_WATCH, stale.deps(1, RED));
  assert.deepEqual(stale.posted, [RED], "an hour-old comment is not 'already said': the first actor did not come this hour");

  const elsewhere = issue928([{ at: Date.UTC(2026, 9, 16, 11, 37), body: RED, issue: 7 }]);
  runJobs(["watch"], AS_WATCH, elsewhere.deps(1, RED));
  assert.deepEqual(elsewhere.posted, [RED], "the same words on another issue are not the report issue's");
});

test("5. watch: a comment read that fails posts anyway and says so; a post that fails is a failed job", () => {
  const unreadable: Reads[] = [{ couldNotAsk: true }, { ghPrints: () => { throw new Error("HTTP 502"); } }, { ghPrints: () => "<html>bad gateway</html>" }, { ghPrints: () => "{}" }];
  for (const reads of unreadable) assertBlindWatchPosts(reads);
  const readable = issue928([{ at: Date.UTC(2026, 9, 16, 11, 40), body: RED }], { reads: { ghPrints: () => JSON.stringify([{ body: RED, created_at: "2026-10-16T11:40:00Z", issue_url: "https://api.github.com/repos/o/r/issues/928" }]) } });
  runJobs(["watch"], AS_WATCH, readable.deps(1, RED));
  assert.deepEqual(readable.posted, [], "CONTROL: a runner that answers a list of comments is read, and the finding is already said");

  const refused = issue928([], { postFails: true });
  assert.equal(runJobs(["watch"], AS_WATCH, refused.deps(1, RED)), 1, "a finding nobody was told of is not a pass");
});

test("5b. watch: a comment read that answers with records that are not comments is a read that failed: it posts anyway, says so, and does not crash", () => {
  const records: unknown[][] = [[{ body: RED.trim() }], [null], ["MAIN IS RED"], [{ body: 7, issue_url: "https://api.github.com/repos/o/r/issues/928" }]];
  for (const answer of records) assertMalformedWatchPosts(answer);
  const wellFormed = issue928([], { reads: { malformed: [{ body: RED, created_at: "2026-10-16T11:40:00Z", issue_url: "https://api.github.com/repos/o/r/issues/928" }] } });
  assert.equal(runJobs(["watch"], AS_WATCH, wellFormed.deps(1, RED)), 0);
  assert.deepEqual(wellFormed.posted, [], "CONTROL: the same words as a well-formed comment ARE already said, so the cases above fail for being malformed");
});

test("6. every selected job runs even when an earlier one failed, the first non-zero is the exit, and each runs its own command against the repository named", () => {
  const ran: string[] = [];
  const environments: Record<string, string>[] = [];
  const dependencies: Dependencies = { run: (argv, environment) => { ran.push(argv.join(" ")); environments.push(environment); return { code: argv[0] === "trunk-sweep" ? 2 : 0, output: "" }; }, gh: noGh, now: () => 0, print: () => {} };
  assert.equal(runJobs(["ready-audit", "gateSweep", "closeRowsSweep"], AS_WATCH, dependencies), 2);
  assert.deepEqual(ran, ["ready:audit", "trunk-sweep", "close-rows-sweep --window=120"]);
  assert.ok(environments.every((environment) => environment.GITHUB_REPOSITORY === "o/r"), "the tool serves the project's repository, not the workflow's own");
  assert.deepEqual(Object.keys(JOBS), ["ready-audit", "gateSweep", "closeRowsSweep", "watch"], "the four jobs of the project's nightly.yml, by its names");
});

/**
 * The fake code host, substituted, holding one open row of `o/r` and the merged pull request `pull` that closes it (the close sweep's world).
 * @param pull the number of the merged pull request
 * @param row the row the pull request closes
 * @param row.number the row's number
 * @param row.body the row's body
 * @param row.labels the row's labels
 */
function worldWithMergedRow(pull: number, { number, body, labels }: MergedRowSpec) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = "o/r";
  world.rows.set(number, fakeRow(world, number, { title: `Row ${number}`, body, labels, milestone: { number: 1, title: "Out of release", description: null, dueOn: null } }));
  world.tail.closing.parents.set(number, 3900);
  world.pulls.set(pull, { number: pull, body: "", headRefName: "agent/x", labels: [], isDraft: false, armed: false, merged: true, mergedAt: "2026-10-10T18:00:00Z", createdAt: "2026-10-10T18:00:00Z", comments: [], closes: [{ number, labels: [] }] });
  world.tail.closing.mergeShas.set(pull, "abc1234");
  substituteCodeHost(host);
  return world;
}

test("7. gateSweep: the first actor dispatches the gate for a tip with no check runs; the second reads check runs and dispatches nothing", () => {
  const host = createFakeCodeHost();
  const { queue } = host.rowsWorld.tail;
  queue.mainSha = "abc1234";
  queue.checkRunTotals.set("abc1234", 0);
  queue.onDispatch = () => { queue.checkRunTotals.set("abc1234", 1); };
  substituteCodeHost(host);
  const actor = (dispatched: string[], found: RegExp, why: string) => {
    const out: string[] = [];
    const error: string[] = [];
    assert.equal(sweepTrunk("o/r", { out: (line) => { out.push(line); }, err: (line) => { error.push(line); } }), 0, error.join("\n"));
    assert.deepEqual(queue.dispatched, dispatched, why);
    assert.match(out.join("\n"), found);
  };
  actor(["trunk.yml"], /carries ZERO check runs -- triggering trunk\.yml/, "POSITIVE CONTROL: the first actor dispatched");
  actor(["trunk.yml"], /already carries 1 check run/, "the second actor dispatched nothing");
});

function silenceConsoleLog(): RestoreConsole {
  const log = console.log;
  console.log = () => {};
  return () => { console.log = log; };
}

test("8. closeRowsSweep: the first actor closes the row and files its verify row; the second finds it ALREADY CLOSED and closes and files nothing", () => {
  const body = "## Region\n\nsrc/foo.ts\n\n## Done-when\n\n1. The tests pass.\n2. One record per use is quoted on #4627.\n";
  const filed: number[] = [];
  const world = worldWithMergedRow(900, { number: 4630, body, labels: ["lane:any", "priority"] });
  const closes = (): number[] => world.calls.filter((call) => call.startsWith("closeCompletedRow #")).map((call) => Number(call.slice("closeCompletedRow #".length)));
  const verify: VerifyEffects = {
    findExisting: (build) => (build.number === 4630 && filed.length > 0 ? 9001 : null),
    create: () => { filed.push(9001); return 9001; },
    blockBy: () => {}, addSubIssue: () => {}, board: () => null,
  };
  const sweep = () => {
    const restoreLog = silenceConsoleLog();
    try { return closeOnePr(900, "o/r", { strip: () => {}, settle: () => ({ settled: true, refused: [] }), verify }); } finally { restoreLog(); }
  };
  assert.deepEqual(sweep(), { failed: [], unsettled: [], skipped: [] });
  assert.deepEqual([closes(), filed], [[4630], [9001]], "POSITIVE CONTROL: the first actor closed the row and filed its verify row");
  assert.deepEqual(sweep(), { failed: [], unsettled: [], skipped: [] });
  assert.deepEqual([closes(), filed], [[4630], [9001]], "the second actor closed nothing and filed nothing");
});

test("9. the workflow: read-only by default, the id-token only on the one job, the token minted and used only when the flag reads true, never the repository's own token, and the clocks after the project's", () => {
  const text = readFileSync(join(SRC, "..", ".github", "workflows", "outside-nightly.yml"), "utf8");
  const workflow = parseYaml(text) as NightlyWorkflow;
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.deepEqual(workflow.on.schedule.map((entry) => entry.cron), ["47 6 * * *", "52 * * * *"], "after the project's 06:17 and :37, off the hour");
  const jobs = Object.values(workflow.jobs);
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0].permissions, { contents: "read", "id-token": "write" });
  const { steps } = jobs[0];
  const flag = steps.find((step) => step.id === "flag");
  assert.match(flag?.run ?? "", /outside-nightly --read-flag >> "\$GITHUB_OUTPUT"/);
  const octo = steps.find((step) => step.uses?.startsWith("octo-sts/action@"));
  assert.equal(octo?.if, "steps.flag.outputs.on == 'true'", "no token is minted while the flag is off");
  assert.equal(octo?.with?.scope, "${{ env.PROJECT_REPOSITORY }}");
  assert.equal(octo?.with?.identity, "outside-nightly");
  const runs = steps.filter((step) => /outside-nightly --repo=/.test(step.run ?? ""));
  assert.equal(runs.length, 2, "the nightly job and the hourly jobs");
  for (const step of runs) {
    assert.match(step.if ?? "", /^steps\.flag\.outputs\.on == 'true' && /, "a run is gated on the flag");
    assert.equal(step.env?.GH_TOKEN, "${{ steps.octo.outputs.token }}", "acts with the exchanged token");
  }
  assert.equal(workflow.env.PROJECT_REPOSITORY, "a11ign/a11ign");
  assert.doesNotMatch(JSON.stringify(workflow), /github\.token|secrets\.GITHUB_TOKEN/, "there is no fallback to this repository's own token");
  const project = steps.find((step) => step.with?.path === "project");
  assert.equal(project?.with?.["persist-credentials"], false, "the project checkout keeps no credential");
});
