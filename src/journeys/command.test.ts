/** The command on a made-up catalogue and made-up result files: the five states, the report, the exit code and the refusals. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import type { EarlierRecord, World } from "./command.test.types.ts";
import { journeysCommand } from "./command.ts";
import type { Journey, JourneyCommandResult, JourneyHost, JourneyResult, Results, TestReport, TestResult, Verification } from "./journeys.types.ts";

const journey = (id: string, fields: Partial<Journey> = {}): Journey => ({
  id, title: `Title of ${id}`, prerequisites: ["a thing"], actions: ["do it"], outcomes: ["it is done"], tests: [{ file: `src/${id}.test.ts`, title: `${id} works` }], paths: [`src/${id}`], gaps: [], ...fields,
});

const ended = (id: string, status: string, message?: string): TestResult => ({ testPath: `src/${id}.test.ts`, fullName: `${id} works`, status, ...(message !== undefined && { errors: [{ message }] }) });

const HEAD = "1111111111111111";
const OLD = "2222222222222222";
const AT = "2027-01-01T00:00:00.000Z";

const worldOf = (fields: Partial<World> = {}): World => ({ tests: [], failedFiles: [], unhandled: [], dirty: false, changed: [], files: new Map(), ran: [], asked: [], ...fields });

const reportAnswered = ({ tests, failedFiles, unhandled }: World): TestReport | null =>
  tests === null ? null : { tests, files: failedFiles.map((testPath) => ({ testPath, status: "fail" })), unhandledErrors: unhandled.map((message) => ({ message })) };

const hostOf = (world: World): JourneyHost => ({
  runTests: (files, fault) => {
    world.ran.push({ files, fault });
    return { report: reportAnswered(world), output: "the runner fell over" };
  },
  head: () => ({ revision: HEAD, dirty: world.dirty }),
  changedSince: (revision, paths) => {
    world.asked.push(revision);
    return paths.some((path) => world.changed.includes(path));
  },
  now: () => new Date(AT),
  read: (path) => world.files.get(path) ?? null,
  write: (path, text) => void world.files.set(path, text),
  defaultOut: "/out",
});

const run = (world: World, journeys: readonly Journey[], ...words: string[]): JourneyCommandResult => journeysCommand(journeys, words, hostOf(world));

const resultsOf = (world: World): Results => JSON.parse(present(world.files.get("/out/results.json"), "the results file")) as Results;

const found = (world: World, id: string): JourneyResult => present(resultsOf(world).journeys.find((result) => result.id === id), id);

const reportIn = (world: World): string => present(world.files.get("/out/report.md"), "the report");

const passOf = (id: string, fields: Partial<Verification> = {}): Verification => ({ revision: OLD, dirty: false, at: "then", tests: [`src/${id}.test.ts: ${id} works`], ...fields });

/**
 * Writes earlier results into `world`, one pass for each of `records`, as a run before this one would have left them.
 * @param world the made-up machine
 * @param records what differs from a plain pass, each with its journey's id
 */
function earlier(world: World, records: readonly EarlierRecord[]): World {
  const journeys = records.map((record) => ({ state: "passed", reason: "", lastVerified: passOf(record.id), lastRun: "passed", isRunNow: true, isFaulted: false, ...record }));
  world.files.set("/out/results.json", JSON.stringify({ revision: OLD, dirty: false, at: "then", journeys }));
  return world;
}

/** Runs `journeys` of `world` with B alone and its test ending as `status`, then with A alone, and answers the state B is left in. */
function stateAfter(world: World, journeys: readonly Journey[], status: string): string {
  Object.assign(world, { tests: [ended("B", status)] });
  run(world, journeys, "--only", "B");
  Object.assign(world, { tests: [ended("A", "pass")] });
  run(world, journeys, "--only", "A");
  return found(world, "B").state;
}

/**
 * Runs `words` and checks the refusal, with nothing run or written.
 * @param journeys the catalogue
 * @param words the command line
 * @param stderr the refusal expected
 */
function assertRefused(journeys: readonly Journey[], words: readonly string[], stderr: string): void {
  const world = worldOf();
  assert.deepEqual(run(world, journeys, ...words), { stdout: "", stderr, code: 2 });
  assert.deepEqual([world.ran, world.files.size], [[], 0]);
}

test("a journey whose every test passed is passed, verified at this revision and time, and the command exits 0", () => {
  const world = worldOf({ tests: [ended("A", "pass"), ended("B", "pass")] });
  const answer = run(world, [journey("A"), journey("B")]);
  assert.equal(answer.code, 0);
  assert.equal(answer.stderr, "");
  assert.equal(answer.stdout, "journeys: 0 failed, 0 skipped, 0 stale, 0 unverified, 2 passed\nreport: /out/report.md\n");
  assert.deepEqual(found(world, "A").lastVerified, { revision: HEAD, dirty: false, at: AT, tests: ["src/A.test.ts: A works"] });
  assert.deepEqual(world.ran, [{ files: ["src/A.test.ts", "src/B.test.ts"], fault: null }]);
});

test("a failed test fails its journey, outranking a skip, and the report and the output give the command that repeats it", () => {
  const two = journey("A", { tests: [{ file: "src/S.test.ts", title: "S works" }, { file: "src/A.test.ts", title: "A works" }] });
  const world = worldOf({ tests: [ended("S", "skip"), ended("A", "fail", "1 !== 2\nat line 3")] });
  const answer = run(world, [two]);
  assert.equal(answer.code, 1);
  assert.equal(found(world, "A").state, "failed");
  assert.equal(found(world, "A").reason, 'src/A.test.ts: "A works" failed: 1 !== 2');
  assert.match(answer.stdout, /^FAILED A: .*\n {2}repeat: node scripts\/journeys\/run\.ts --only A$/m);
  assert.match(reportIn(world), /^## Failed \(1\)\n\n- A Title of A: .*\n {2}Repeat: `node scripts\/journeys\/run\.ts --only A`$/m);
});

test("a named test with no result, and a run that wrote no report, are failures and not gaps", () => {
  const missing = worldOf({ tests: [] });
  assert.equal(run(missing, [journey("A")]).code, 1);
  assert.equal(found(missing, "A").reason, 'src/A.test.ts: no result for "A works"');
  const silent = worldOf({ tests: null });
  assert.equal(run(silent, [journey("A")]).code, 1);
  assert.equal(found(silent, "A").reason, "the test run wrote no report: the runner fell over");
});

test("a skipped test leaves its journey skipped with the runner's reason, not passed, and the earlier verification kept", () => {
  const world = earlier(worldOf({ tests: [ended("A", "skip")] }), [{ id: "A" }]);
  assert.equal(run(world, [journey("A")]).code, 0);
  assert.equal(found(world, "A").state, "skipped");
  assert.equal(found(world, "A").reason, 'src/A.test.ts: the test runner skipped "A works"');
  assert.equal(found(world, "A").lastVerified?.revision, OLD);
  assert.match(reportIn(world), /^## Skipped \(1\)\n\n- A Title of A: /m);
});

test("a journey with no test is unverified, runs nothing and does not fail the command", () => {
  const world = worldOf();
  assert.equal(run(world, [journey("A", { tests: [], gaps: ["nothing drives it"] })]).code, 0);
  assert.equal(found(world, "A").state, "unverified");
  assert.equal(found(world, "A").reason, "no test is linked");
  assert.deepEqual([found(world, "A").lastRun, found(world, "A").lastVerified], [null, null]);
  assert.deepEqual(world.ran, []);
  assert.match(reportIn(world), /^Coverage gaps:\n- nothing drives it$/m);
});

test("--only runs that journey alone; another stays passed while its paths are unchanged and is stale once one changed", () => {
  const world = earlier(worldOf({ tests: [ended("A", "pass")], changed: ["src/C"] }), [{ id: "B" }, { id: "C" }]);
  const answer = run(world, [journey("A"), journey("B"), journey("C"), journey("D")], "--only", "A");
  assert.equal(answer.code, 0);
  assert.deepEqual(world.ran, [{ files: ["src/A.test.ts"], fault: null }]);
  assert.deepEqual(["B", "C", "D"].map((id) => found(world, id).state), ["passed", "stale", "unverified"]);
  assert.equal(found(world, "C").reason, "a path it depends on changed since it passed at 222222222");
  assert.match(reportIn(world), /^## Stale \(1\)\n\n- C Title of C: /m);
});

test("a pass at this very revision is not asked about, unless the checkout has changes now", () => {
  const at = { lastVerified: passOf("B", { revision: HEAD }) };
  const clean = earlier(worldOf({ changed: ["src/B"] }), [{ id: "B", ...at }]);
  run(clean, [journey("A"), journey("B")], "--only", "A");
  assert.deepEqual([found(clean, "B").state, clean.asked], ["passed", []]);
  const dirty = earlier(worldOf({ changed: ["src/B"], dirty: true }), [{ id: "B", ...at }]);
  run(dirty, [journey("A"), journey("B")], "--only", "A");
  assert.deepEqual([found(dirty, "B").state, dirty.asked], ["stale", [HEAD]]);
});

test("a pass made with uncommitted changes proves no revision, so it is stale when not run again", () => {
  const world = earlier(worldOf(), [{ id: "B", lastVerified: passOf("B", { revision: HEAD, dirty: true }) }]);
  run(world, [journey("A"), journey("B")], "--only", "A");
  assert.equal(found(world, "B").reason, "it last passed at 111111111 with uncommitted changes, which no revision holds");
});

test("a change to a journey's own test file, or to the tests it lists, makes its pass stale", () => {
  const journeys = [journey("A"), journey("B")];
  const edited = earlier(worldOf({ changed: ["src/B.test.ts"] }), [{ id: "B" }]);
  run(edited, journeys, "--only", "A");
  assert.equal(found(edited, "B").state, "stale");
  const relisted = earlier(worldOf(), [{ id: "B", lastVerified: passOf("B", { tests: ["src/B.test.ts: an older title"] }) }]);
  run(relisted, journeys, "--only", "A");
  assert.equal(found(relisted, "B").reason, "its tests changed since it passed at 222222222");
});

test("a journey that failed or was skipped at its last run is not carried as passed until it passes again", () => {
  const journeys = [journey("A"), journey("B")];
  const world = earlier(worldOf(), [{ id: "B" }]);
  assert.equal(stateAfter(world, journeys, "fail"), "unverified");
  assert.equal(found(world, "B").reason, "its tests were not run this time, and the last run of them failed");
  assert.equal(stateAfter(world, journeys, "skip"), "unverified");
  assert.equal(found(world, "B").reason, "its tests were not run this time, and the last run of them skipped one");
  assert.equal(stateAfter(world, journeys, "pass"), "passed");
});

test("a failure of an earlier run does not set this run's exit code", () => {
  const world = earlier(worldOf({ tests: [ended("A", "pass")] }), [{ id: "B", state: "failed", lastRun: "failed" }]);
  assert.equal(run(world, [journey("A"), journey("B")], "--only", "A").code, 0);
});

test("a run with a deliberate fault reports the failure and leaves what was proven before as it was", () => {
  const journeys = [journey("A"), journey("B", { fault: "a worker wedges" })];
  const world = earlier(worldOf({ tests: [ended("B", "fail", "wedged")] }), [{ id: "B" }]);
  assert.equal(run(world, journeys, "--only", "B", "--fault", "B").code, 1);
  assert.deepEqual([found(world, "B").state, found(world, "B").lastRun, found(world, "B").lastVerified?.revision], ["failed", "passed", OLD]);
  world.tests = [ended("A", "pass")];
  run(world, journeys, "--only", "A");
  assert.equal(found(world, "B").state, "passed");
});

test("a test file that failed outside its tests, and an error no test owns, fail a journey whose tests all passed", () => {
  const hook = worldOf({ tests: [ended("A", "pass")], failedFiles: ["src/A.test.ts"] });
  assert.equal(run(hook, [journey("A")]).code, 1);
  assert.equal(found(hook, "A").reason, "src/A.test.ts failed outside its tests, in a hook or while it loaded");
  const beside = worldOf({ tests: [ended("A", "pass"), ended("B", "fail", "no")], failedFiles: ["src/A.test.ts", "src/B.test.ts"] });
  run(beside, [journey("A"), journey("B")]);
  assert.equal(found(beside, "A").state, "failed", "another file's failed test does not explain this file's failure");
  const loose = worldOf({ tests: [ended("A", "pass")], unhandled: ["rejected\nat line 1"] });
  assert.equal(run(loose, [journey("A")]).code, 1);
  assert.equal(found(loose, "A").reason, "the test run had an unhandled error: rejected");
});

const inShared = (id: string, status: string): TestResult => ({ testPath: "src/S.test.ts", fullName: `${id} works`, status });

const sharing = (id: string): Journey => journey(id, { tests: [{ file: "src/S.test.ts", title: `${id} works` }] });

test("a file failed by one of its tests fails only the journeys that name that test", () => {
  const world = worldOf({ tests: [inShared("A", "pass"), inShared("B", "fail")], failedFiles: ["src/S.test.ts"] });
  run(world, [sharing("A"), sharing("B")]);
  assert.deepEqual([found(world, "A").state, found(world, "B").state], ["passed", "failed"]);
});

test("--out names the folder the results go to, and --only may be repeated", () => {
  const world = worldOf({ tests: [ended("A", "pass"), ended("B", "pass")] });
  run(world, [journey("A"), journey("B"), journey("C")], "--only", "A", "--only", "B", "--out", "/elsewhere");
  assert.deepEqual(world.files.keys().toArray(), ["/elsewhere/results.json", "/elsewhere/report.md"]);
  assert.deepEqual(world.ran.map(({ files }) => files), [["src/A.test.ts", "src/B.test.ts"]]);
});

test("a command line that cannot be read is refused with exit 2, not the exit of a failed journey", () => {
  for (const words of [["--onyl", "A"], ["--fault"], ["A"]]) assertUnread(words);
});

/** Checks that `words` are refused as unreadable, with nothing run. */
function assertUnread(words: readonly string[]): void {
  const world = worldOf();
  const answer = run(world, [journey("A")], ...words);
  assert.equal(answer.code, 2, words.join(" "));
  assert.match(answer.stderr, /^journeys: /);
  assert.deepEqual(world.ran, []);
}

test("--fault passes the journey to the tests, and the command that repeats its failure carries it", () => {
  const world = worldOf({ tests: [ended("A", "fail", "wedged"), ended("B", "fail", "no")] });
  const answer = run(world, [journey("A", { fault: "a worker wedges" }), journey("B")], "--fault", "A");
  assert.deepEqual(world.ran.map(({ fault }) => fault), ["A"]);
  assert.match(answer.stdout, /repeat: node scripts\/journeys\/run\.ts --only A --fault A$/m);
  assert.match(answer.stdout, /repeat: node scripts\/journeys\/run\.ts --only B$/m);
});

test("an unknown journey, a fault on a journey with none, and a fault --only leaves out are refused before anything runs", () => {
  const journeys = [journey("A", { fault: "breaks" }), journey("B")];
  const refusals: ReadonlyArray<readonly [readonly string[], string]> = [
    [["--only", "Z"], "journeys: no journey Z; the journeys are A, B\n"],
    [["--fault", "Y"], "journeys: no journey Y; the journeys are A, B\n"],
    [["--fault", "B"], "journeys: B has no fault to inject; --fault takes A\n"],
    [["--fault", "A", "--only", "B"], "journeys: --fault A breaks a journey that --only leaves out\n"],
  ];
  for (const [words, stderr] of refusals) assertRefused(journeys, words, stderr);
  const world = worldOf({ tests: [ended("A", "pass")] });
  assert.equal(run(world, journeys, "--fault", "A", "--only", "A").code, 0);
});

test("earlier results that cannot be read are said, and nothing is carried over", () => {
  const world = worldOf({ tests: [ended("A", "pass")], files: new Map([["/out/results.json", "{ torn"]]) });
  const answer = run(world, [journey("A"), journey("B")], "--only", "A");
  assert.match(answer.stderr, /^journeys: the earlier results could not be read, so none is carried over: SyntaxError/);
  assert.equal(found(world, "B").state, "unverified");
});

test("the report names the revision, counts each state, and gives each journey what the catalogue says of it", () => {
  const world = worldOf({ tests: [ended("A", "pass")], dirty: true });
  run(world, [journey("A")]);
  const report = reportIn(world);
  assert.match(report, new RegExp(String.raw`^Revision ${HEAD} with uncommitted changes, run at ${AT}\.$`, "m"));
  assert.match(report, /^1 journeys: 0 failed, 0 skipped, 0 stale, 0 unverified, 1 passed\. Only passed counts as proven\.$/m);
  assert.match(report, /^## Failed \(0\)\n\nNone\.$/m);
  assert.match(report, new RegExp(String.raw`^### A Title of A: passed\n\nLast verified: ${HEAD} with uncommitted changes at `, "m"));
  for (const line of ["- a thing", "- do it", "- it is done", "- src/A.test.ts: A works", "Coverage gaps: none"]) assert.ok(report.split("\n").includes(line), line);
});
