// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the reads and writes are the fake code host's, seeded with a world (A11-160, step 9); nothing reaches GitHub, git or herdr
/**
 * #5098: A FAILURE SHARED BY OPEN PULL REQUESTS MUST BE ONE THE PRs DID NOT CAUSE, and a hold is a reading of its incident row.
 *
 * THE DEFECT, 2026-10-11 14:04Z-16:05Z: eight `ci-shared-failure` incidents grouped red PRs whose failures were NOT the same failure. control#53 and control#58 each failed
 * ONE test of their own (`fleet-watch.test.ts`, `fleet-layer/entry-points.test.ts`), and were grouped because (a) the `gate` roll-up job fails on every red PR and prints one
 * script, and (b) the `checks` job's "first error line" was a pnpm `WARN Failed to create bin ...` line, identical on every PR. Closing the row then released nothing: the hold was
 * recomputed from the live reds, no OPEN row carried the marker, and a fresh row was filed. control#53's worker heard nothing for two hours.
 *
 * THE FIXTURES BELOW ARE THOSE JOBS' REAL LOGS (a11ign/control runs 38142093391 and 38145327395, `gh api repos/a11ign/control/actions/jobs/<id>/logs`), trimmed to the lines
 * that decide the signature and left byte-for-byte. Every test reaches the code from `sharedFailuresNow`, the gate's own call, with the same rollup shape the gate reads.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { sharedFailuresNow } from "../../work-gate/causes/org-health-github-incident.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import type { FakeGhSeed, Job, PullRequestRef, SeededRow, WakeOrder } from "./work-gate-shared-failure.types.ts";

afterEach(() => forgetActivation());

const NOW = Date.parse("2026-10-11T17:00:00Z");
const MINUTE = 60_000;
const at = (msAgo: number): string => new Date(NOW - msAgo).toISOString();

/** The byte-order mark that opens a runner log. */
const BYTE_ORDER_MARK = "\u{FEFF}";
/** The thin space that pnpm prints around its WARN label. */
const THIN_SPACE = "\u{2009}";
/** The escape character that opens an ANSI colour or style sequence. */
const ESCAPE_CHARACTER = "\u{1B}";
/** The heavy multiplication sign that pnpm prints before its problem count. */
const HEAVY_MULTIPLICATION_X = "\u{2716}";
/** The ballot X that a test runner prints beside a failing test. */
const BALLOT_X = "\u{2717}";
/** The em dash that a script's error text uses. */
const EM_DASH = "\u{2014}";

const CHECKS_FLEET_WATCH = [
  `${BYTE_ORDER_MARK}2026-10-11T13:10:15.4768302Z Current runner version: '2.337.0'`,
  "2026-10-11T13:10:15.4793734Z ##[group]Runner Image Provisioner",
  `2026-10-11T13:10:30.5992054Z ${THIN_SPACE}WARN${THIN_SPACE} Failed to create bin at /home/runner/work/control/control/core/node_modules/.pnpm/@a11ign+judge@0.5.1_@a11ign+scorer@packages+scorer_@anthropic-ai+sdk@0.131.0/node_modules/@a11ign/judge/node_modules/.bin/a11ign-scorer-fetch-encoder. ENOENT: no such file or directory, open '/home/runner/work/control/control/core/node_modules/.pnpm/@a11ign+judge@0.5.1_@a11ign+scorer@packages+scorer_@anthropic-ai+sdk@0.131.0/node_modules/@a11ign/scorer/dist/fetch-encoder.mjs'`,
  `2026-10-11T13:10:30.6823504Z ${THIN_SPACE}WARN${THIN_SPACE} Failed to create bin at /home/runner/work/control/control/core/packages/cli/node_modules/.bin/a11ign-scorer-fetch-encoder. ENOENT: no such file or directory, open '/home/runner/work/control/control/core/packages/scorer/dist/fetch-encoder.mjs'`,
  `2026-10-11T13:10:52.1506209Z ${HEAVY_MULTIPLICATION_X} 930 problems (0 errors, 930 warnings)`,
  `2026-10-11T13:11:34.6805921Z  ${ESCAPE_CHARACTER}[1m${ESCAPE_CHARACTER}[31m${BALLOT_X}${ESCAPE_CHARACTER}[39m${ESCAPE_CHARACTER}[22m ${ESCAPE_CHARACTER}[90mpackages/control/src/${ESCAPE_CHARACTER}[39m${ESCAPE_CHARACTER}[36mfleet-watch.test.ts${ESCAPE_CHARACTER}[39m ${ESCAPE_CHARACTER}[90m(72)${ESCAPE_CHARACTER}[39m`,
  `2026-10-11T13:11:34.6808118Z   ${ESCAPE_CHARACTER}[31m${BALLOT_X}${ESCAPE_CHARACTER}[39m postUseOnce: a tick that lands WHILE the first is posting posts nothing (the day is reserved before the post, #53 review)${ESCAPE_CHARACTER}[90m (39ms)${ESCAPE_CHARACTER}[39m`,
  "2026-10-11T13:13:30.8687351Z ",
  `2026-10-11T13:13:30.8687830Z ${ESCAPE_CHARACTER}[1mSummary of all failing tests:${ESCAPE_CHARACTER}[22m`,
  "2026-10-11T13:13:30.8688101Z ",
  `2026-10-11T13:13:30.8690463Z ${ESCAPE_CHARACTER}[41m${ESCAPE_CHARACTER}[37m${ESCAPE_CHARACTER}[1m FAIL ${ESCAPE_CHARACTER}[22m${ESCAPE_CHARACTER}[39m${ESCAPE_CHARACTER}[49m ${ESCAPE_CHARACTER}[90mpackages/control/src/${ESCAPE_CHARACTER}[39m${ESCAPE_CHARACTER}[36mfleet-watch.test.ts${ESCAPE_CHARACTER}[39m ${ESCAPE_CHARACTER}[2m>${ESCAPE_CHARACTER}[22m postUseOnce: a tick that lands WHILE the first is posting posts nothing (the day is reserved before the post, #53 review)`,
  `2026-10-11T13:13:30.8692300Z ${ESCAPE_CHARACTER}[31m${ESCAPE_CHARACTER}[1mAssertionError${ESCAPE_CHARACTER}[22m${ESCAPE_CHARACTER}[39m${ESCAPE_CHARACTER}[31m: the racing tick found the day reserved`,
  "2026-10-11T13:13:30.8693049Z + actual - expected",
  "2026-10-11T13:13:30.8693316Z ",
  "2026-10-11T13:13:30.8693478Z + 'posted'",
  "2026-10-11T13:13:30.8693849Z - 'in-progress'",
  "2026-10-11T13:13:30.8943419Z ",
  "2026-10-11T13:13:30.9394105Z JSON report written to: /home/runner/work/control/control/core/node_modules/.cache/rstest-run-records/core-2026-10-11T13-10-57-964Z-2972.json",
  "2026-10-11T13:13:31.0013304Z ##[error]Process completed with exit code 1.",
] as string[];
const CHECKS_FLEET_CONVERGE = [
  `${BYTE_ORDER_MARK}2026-10-11T13:59:02.1396018Z Current runner version: '2.337.0'`,
  "2026-10-11T13:59:02.1415783Z ##[group]Runner Image Provisioner",
  `2026-10-11T13:59:15.8842757Z ${THIN_SPACE}WARN${THIN_SPACE} Failed to create bin at /home/runner/work/control/control/core/node_modules/.pnpm/@a11ign+judge@0.5.1_@a11ign+scorer@packages+scorer_@anthropic-ai+sdk@0.131.0/node_modules/@a11ign/judge/node_modules/.bin/a11ign-scorer-fetch-encoder. ENOENT: no such file or directory, open '/home/runner/work/control/control/core/node_modules/.pnpm/@a11ign+judge@0.5.1_@a11ign+scorer@packages+scorer_@anthropic-ai+sdk@0.131.0/node_modules/@a11ign/scorer/dist/fetch-encoder.mjs'`,
  `2026-10-11T13:59:15.9387711Z ${THIN_SPACE}WARN${THIN_SPACE} Failed to create bin at /home/runner/work/control/control/core/packages/cli/node_modules/.bin/a11ign-scorer-fetch-encoder. ENOENT: no such file or directory, open '/home/runner/work/control/control/core/packages/scorer/dist/fetch-encoder.mjs'`,
  `2026-10-11T13:59:34.5068974Z ${HEAVY_MULTIPLICATION_X} 912 problems (0 errors, 912 warnings)`,
  `2026-10-11T14:00:33.7865291Z  ${ESCAPE_CHARACTER}[1m${ESCAPE_CHARACTER}[31m${BALLOT_X}${ESCAPE_CHARACTER}[39m${ESCAPE_CHARACTER}[22m ${ESCAPE_CHARACTER}[90mpackages/control/src/fleet-layer/${ESCAPE_CHARACTER}[39m${ESCAPE_CHARACTER}[36mentry-points.test.ts${ESCAPE_CHARACTER}[39m ${ESCAPE_CHARACTER}[90m(7)${ESCAPE_CHARACTER}[39m`,
  `2026-10-11T14:00:33.7867641Z   ${ESCAPE_CHARACTER}[31m${BALLOT_X}${ESCAPE_CHARACTER}[39m #1086 RATCHET: the plain-form population may shrink and may not grow${ESCAPE_CHARACTER}[90m (335ms)${ESCAPE_CHARACTER}[39m`,
  "2026-10-11T14:01:36.5293813Z ",
  `2026-10-11T14:01:36.5294261Z ${ESCAPE_CHARACTER}[1mSummary of all failing tests:${ESCAPE_CHARACTER}[22m`,
  "2026-10-11T14:01:36.5294853Z ",
  `2026-10-11T14:01:36.5314447Z ${ESCAPE_CHARACTER}[41m${ESCAPE_CHARACTER}[37m${ESCAPE_CHARACTER}[1m FAIL ${ESCAPE_CHARACTER}[22m${ESCAPE_CHARACTER}[39m${ESCAPE_CHARACTER}[49m ${ESCAPE_CHARACTER}[90mpackages/control/src/fleet-layer/${ESCAPE_CHARACTER}[39m${ESCAPE_CHARACTER}[36mentry-points.test.ts${ESCAPE_CHARACTER}[39m ${ESCAPE_CHARACTER}[2m>${ESCAPE_CHARACTER}[22m #1086 RATCHET: the plain-form population may shrink and may not grow`,
  `2026-10-11T14:01:36.5324128Z ${ESCAPE_CHARACTER}[31m${ESCAPE_CHARACTER}[1mAssertionError${ESCAPE_CHARACTER}[22m${ESCAPE_CHARACTER}[39m${ESCAPE_CHARACTER}[31m: these declare an entry guard in the symlink-blind form and are not in the baseline:`,
  "2026-10-11T14:01:36.5324868Z   packages/control/src/fleet-converge.ts",
  `2026-10-11T14:01:36.5326760Z Use import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : \"\").href ${EM_DASH} reaching a file through a symlink (npm's .bin, npx's tmpdir staging, or macOS's /tmp -> /private/tmp) otherwise skips main() and exits 0, with no error and no output.`,
  "2026-10-11T14:01:36.5328106Z + actual - expected",
  "2026-10-11T14:01:36.5328309Z ",
  "2026-10-11T14:01:36.5328415Z + [",
  "2026-10-11T14:01:36.5402199Z ",
  "2026-10-11T14:01:36.5733287Z JSON report written to: /home/runner/work/control/control/core/node_modules/.cache/rstest-run-records/core-2026-10-11T13-59-38-885Z-2709.json",
  "2026-10-11T14:01:36.6243561Z ##[error]Process completed with exit code 1.",
] as string[];
const GATE = [
  `${BYTE_ORDER_MARK}2026-10-11T13:13:37.5241927Z Current runner version: '2.337.0'`,
  "2026-10-11T13:13:37.5262319Z ##[group]Runner Image Provisioner",
  `2026-10-11T13:13:37.6738267Z ${ESCAPE_CHARACTER}[36;1m  if [ \"$result\" != \"success\" ]; then${ESCAPE_CHARACTER}[0m`,
  `2026-10-11T13:13:37.6739472Z ${ESCAPE_CHARACTER}[36;1m    echo \"::error::a job reported '$result', not success\"${ESCAPE_CHARACTER}[0m`,
  `2026-10-11T13:13:37.6740658Z ${ESCAPE_CHARACTER}[36;1m    exit 1${ESCAPE_CHARACTER}[0m`,
  `2026-10-11T13:13:37.6741386Z ${ESCAPE_CHARACTER}[36;1m  fi${ESCAPE_CHARACTER}[0m`,
  `2026-10-11T13:13:37.6742065Z ${ESCAPE_CHARACTER}[36;1mdone${ESCAPE_CHARACTER}[0m`,
  "2026-10-11T13:13:38.1357591Z shell: /usr/bin/bash -e {0}",
  "2026-10-11T13:13:38.1358369Z env:",
  "2026-10-11T13:13:38.1358837Z   CORE_REF: b6d3cbd7616dd68d52726a5c63201f453d0ead62",
  "2026-10-11T13:13:38.1359403Z ##[endgroup]",
  "2026-10-11T13:13:38.1562373Z ##[error]a job reported 'failure', not success",
  "2026-10-11T13:13:38.1575045Z ##[error]Process completed with exit code 1.",
  "2026-10-11T13:13:38.1697278Z Cleaning up orphan processes",
] as string[];

const checksJob = (failed: string, ...lines: string[]): Job => ({ failed, log: lines.join("\n") });
const RSTEST = 'Run pnpm exec rstest run --config scripts/rstest/rstest.config.ts --include "packages/control/**/*.test.ts"';
/** A roll-up job is no cause under any job name: it is recognised by the step it fails and the line its script prints. */
const ROLL_UP = "Every job ran, and ran clean";

const jobUrl = (job: number) => `https://github.com/a11ign/control/actions/runs/${job + 1000}/job/${job}`;
const failing = (name: string, job: number) => ({ name, conclusion: "FAILURE", status: "COMPLETED", detailsUrl: jobUrl(job), completedAt: at(30 * MINUTE) });
/**
 * An open PR as the gate's `prs` carry it: `repoKey` names a repository that is not the primary's.
 * @param number the pull request's number
 * @param checks the failing check runs on its roll-up
 */
const pr = (number: number, checks: ReturnType<typeof failing>[]) =>
  ({ repoKey: "control", number, repo: "a11ign/control", statusCheckRollup: checks });
const order = (number: number, session: string) =>
  ({ cause: "pr-checks-failing", subject: `pr-control#${number}`, session, discriminator: "red", prompt: "A CHECK IS RED." });

const tick = (orders: object[], prs: object[], gh: ReturnType<typeof fakeGh>) => {
  gh.seedFiles(prs as PullRequestRef[]);
  return sharedFailuresNow(orders, prs, { run: gh.run, nowMs: NOW }) as WakeOrder[];
};
/** The `run` a caller is handed: the fake code host acts on its own state, so no run is ever made. */
const run = (): string => { throw new Error("the fake code host acts on its own state: no run is made"); };
/**
 * The fake code host in place, its world holding: the jobs by id (the first failed step and the log), the files each pull request changes (`changed`, a `README.md` for one a test names nothing for), and the
 * incident rows. `run` is the `run` the caller is handed, which the fake code host never calls. What the gate wrote is the world's: rows filed, labels created, rows on the board.
 * @param given the world to seed
 * @param given.jobs the jobs by id, each with its first failed step and its log
 * @param given.changed the files each pull request changes, by pull request number
 * @param given.rows the incident rows already on the host
 */
function fakeGh({ jobs = {}, changed = {}, rows = [] }: FakeGhSeed = {}) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.now = () => NOW;
  world.nextNumber = 900 + rows.length;
  for (const row of rows) world.rows.set(row.number, fakeRow(world, row.number, { ...row, closedAt: row.closedAt ?? null }));
  for (const [id, job] of Object.entries(jobs)) world.tail.classes.jobs.set(id, { failedStep: job.failed, log: job.log });
  substituteCodeHost(host);
  const seedFiles = (prs: PullRequestRef[]) => {
    for (const { repo, number } of prs) if (!world.tail.classes.pullFiles.has(`${repo}#${number}`)) world.tail.classes.pullFiles.set(`${repo}#${number}`, changed[number] ?? ["README.md"]);
  };
  const seeded = rows.length;
  const writes = (): string[] => [...world.rows.values().drop(seeded).map((row) => `filed #${row.number}`), ...world.labelsCreated.map((label) => `label ${label}`),
    ...world.rows.values().filter((row) => row.onBoard).map((row) => `boarded #${row.number}`)];
  return { run, world, seedFiles, writes, seededRows: seeded };
}
const subjects = (orders: WakeOrder[]) => orders.map((o) => o.subject);
const filed = (g: ReturnType<typeof fakeGh>) => g.writes().filter((w) => w.startsWith("filed ")).length;

/** control#53 and control#58 exactly as the gate saw them: a `checks` job with its own failing test, and the `gate` roll-up. */
const control = () => ({
  jobs: { 1: checksJob(RSTEST, ...CHECKS_FLEET_WATCH), 2: checksJob(RSTEST, ...CHECKS_FLEET_CONVERGE), 3: checksJob(ROLL_UP, ...GATE), 4: checksJob(ROLL_UP, ...GATE) },
  prs: [pr(53, [failing("checks", 1), failing("gate", 3)]),
    pr(58, [failing("checks", 2), failing("gate", 4)])],
  orders: [order(53, "worker-5016"), order(58, "worker-5023")],
});

test("#5098 THE REAL LOGS: control#53 and control#58 fail different tests of their own, so neither is held and no incident is filed", () => {
  const { jobs, prs, orders } = control();
  const gh = fakeGh({ jobs, changed: { 53: ["packages/control/src/fleet-watch.test.ts"], 58: ["packages/control/src/fleet-converge.ts"] } });
  assert.deepEqual(subjects(tick(orders, prs, gh)), ["pr-control#53", "pr-control#58"]);
  assert.equal(filed(gh), 0, "no incident row");
  assert.deepEqual(gh.writes(), [], "nothing is written");
});

test("#5098 THE ROLL-UP: PRs whose only common line is the `gate` job's are not grouped, even when its log is the only one read", () => {
  const { jobs, orders } = control();
  const prs = [pr(53, [failing("gate", 3)]), pr(58, [failing("gate", 4)])];
  const gh = fakeGh({ jobs });
  assert.deepEqual(subjects(tick(orders, prs, gh)), ["pr-control#53", "pr-control#58"]);
  assert.equal(filed(gh), 0);
  const renamed = [pr(53, [failing("ci-ok", 3)]), pr(58, [failing("ci-ok", 4)])];
  const renamedGh = fakeGh({ jobs });
  assert.deepEqual(subjects(tick(orders, renamed, renamedGh)), ["pr-control#53", "pr-control#58"]);
});

test("#5098 A WARNING IS NOT THE FAILURE: two PRs whose logs share only a package manager's `WARN` line are not grouped", () => {
  const warn = `2026-10-11T13:10:30.5992054Z ${THIN_SPACE}WARN${THIN_SPACE} Failed to create bin at /home/runner/work/control/control/core/node_modules/.bin/a11ign. ENOENT: no such file or directory`;
  const exit = "2026-10-11T13:13:31.0013304Z ##[error]Process completed with exit code 1.";
  const jobs = { 1: checksJob(RSTEST, warn, exit), 2: checksJob(RSTEST, warn, exit) };
  const prs = [pr(53, [failing("checks", 1)]), pr(58, [failing("checks", 2)])];
  const { orders } = control();
  const gh = fakeGh({ jobs });
  assert.deepEqual(subjects(tick(orders, prs, gh)), ["pr-control#53", "pr-control#58"]);
  assert.equal(filed(gh), 0);
});

/** A failure is the PR's own when the PR changes the source the failing test covers, as `shared.ts` for `shared.test.ts`. */
const SAME_TEST = "2026-10-11T13:13:30.8690463Z  FAIL  packages/control/src/shared.test.ts > the registry answers";
const SAME_FILES = { jobs: { 1: checksJob(RSTEST, SAME_TEST), 2: checksJob(RSTEST, SAME_TEST) } };
const bothRed = [pr(61, [failing("checks", 1)]), pr(62, [failing("checks", 2)])];
const bothOrders = [order(61, "worker-61"), order(62, "worker-62")];

test("#5098 OUTSIDE THE DIFF: two PRs failing the SAME test in a file neither changes ARE grouped, and a failure in a file a PR changes never is", () => {
  const outside = fakeGh({ ...SAME_FILES, changed: { 61: ["docs/a.md"], 62: ["docs/b.md"] } });
  assert.deepEqual(tick(bothOrders, bothRed, outside), [], "the shared failure wakes nobody");
  assert.equal(filed(outside), 1, "and is ONE incident");
  const touched = fakeGh({ ...SAME_FILES, changed: { 61: ["packages/control/src/shared.ts"], 62: ["docs/b.md"] } });
  assert.deepEqual(subjects(tick(bothOrders, bothRed, touched)), ["pr-control#61", "pr-control#62"]);
  assert.equal(filed(touched), 0);
  const unread = fakeGh(SAME_FILES);
  for (const { repo, number } of bothRed) unread.world.tail.classes.pullFiles.set(`${repo}#${number}`, new Error("403"));
  assert.deepEqual(subjects(tick(bothOrders, bothRed, unread)), ["pr-control#61", "pr-control#62"]);
});

const INSTALL = "2026-10-11T09:42:11.123Z ##[error]npm ERR! 404 Not Found - GET https://registry/agent-org-0.155.4.tgz";
/** Two PRs failing the same install step, which the gate groups under one signature; a PR that a closed incident never named is a new incident even with that signature. */
const SETUP = { jobs: { 1: checksJob("Install agent-org", INSTALL), 2: checksJob("Install agent-org", INSTALL) } };

test("#5098 SETUP: two PRs failing the same install step ARE grouped, whatever they change", () => {
  const gh = fakeGh({ ...SETUP, changed: { 61: ["package.json"], 62: ["pnpm-lock.yaml"] } });
  assert.deepEqual(tick(bothOrders, bothRed, gh), []);
  assert.equal(filed(gh), 1);
});

const rowFor = (g: ReturnType<typeof fakeGh>) => g.world.rows.get(900 + g.seededRows)!;

test("#5098 CLOSING THE INCIDENT RELEASES THE HOLDS AT ONCE, and the signature is not filed again for 24h", () => {
  const first = fakeGh(SETUP);
  assert.deepEqual(tick(bothOrders, bothRed, first), []);
  const body = String(rowFor(first).body);
  const closed = fakeGh({ ...SETUP, rows: [{ number: 900, state: "CLOSED", createdAt: at(40 * MINUTE), closedAt: at(1 * MINUTE), body, labels: ["ci-shared-failure"] }] });
  const out = tick(bothOrders, bothRed, closed);
  assert.deepEqual(subjects(out), ["pr-control#61", "pr-control#62"]);
  assert.match(out[0].prompt, /HOLD RELEASED \(#900: its incident row was closed\)/);
  assert.match(out[0].prompt, /Install agent-org/);
  assert.equal(filed(closed), 0, "and no second row is filed for the same signature");
  const stale = fakeGh({ ...SETUP, rows: [{ number: 900, state: "CLOSED", createdAt: at(40 * 60 * MINUTE), closedAt: at(25 * 60 * MINUTE), body, labels: ["ci-shared-failure"] }] });
  assert.deepEqual(tick(bothOrders, bothRed, stale), []);
  assert.equal(filed(stale), 1);
  const third = [...bothRed, pr(63, [failing("checks", 3)])];
  const joined = fakeGh({ jobs: { ...SETUP.jobs, 3: SETUP.jobs[1] }, rows: [{ number: 900, state: "CLOSED", createdAt: at(40 * MINUTE), closedAt: at(1 * MINUTE), body, labels: ["ci-shared-failure"] }] });
  assert.deepEqual(tick([...bothOrders, order(63, "worker-63")], third, joined), []);
  assert.equal(filed(joined), 1);
});

test("#5098 A HOLD WAITS FOR ITS ROW (#1557): past 15 minutes, an open row still holds its PRs until it closes, claimed or not", () => {
  const first = fakeGh(SETUP);
  tick(bothOrders, bothRed, first);
  const body = String(rowFor(first).body);
  const row = (ageMin: number, labels: string[]): SeededRow => ({ number: 900, state: "OPEN", createdAt: at(ageMin * MINUTE), body, labels });
  const young = fakeGh({ ...SETUP, rows: [row(14, ["ci-shared-failure"])] });
  assert.deepEqual(tick(bothOrders, bothRed, young), [], "14 minutes: still held");
  const old = fakeGh({ ...SETUP, rows: [row(16, ["ci-shared-failure"])] });
  assert.deepEqual(tick(bothOrders, bothRed, old), [], "16 minutes, unclaimed: still held, no worker is woken");
  const claimed = fakeGh({ ...SETUP, rows: [row(16, ["ci-shared-failure", "in-progress", "session:worker-9"])] });
  assert.deepEqual(tick(bothOrders, bothRed, claimed), [], "16 minutes but CLAIMED: held");
  assert.equal(filed(claimed) + filed(old), 0, "an open row is joined, never refiled");
});

test("#5098 A HOLD WITH NO ROW BEHIND IT IS NOT A HOLD: when the incident row cannot be filed the orders go out", () => {
  const gh = fakeGh(SETUP);
  gh.world.failures.set("fileSharedFailureRow", new Error("rate limited"));
  gh.seedFiles(bothRed);
  const out = sharedFailuresNow(bothOrders, bothRed, { run: gh.run, nowMs: NOW }) as WakeOrder[];
  assert.deepEqual(subjects(out), ["pr-control#61", "pr-control#62"]);
});
