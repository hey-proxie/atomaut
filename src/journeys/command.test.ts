/** The command on a made-up catalogue and made-up result files: the five states, the report, the exit code and the refusals. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { journeysCommand } from "./command.ts";
import type { Journey, JourneyCommandResult, JourneyHost, JourneyOptions, JourneyResult, Results, TestResult } from "./journeys.types.ts";

const journey = (id: string, fields: Partial<Journey> = {}): Journey => ({
  id, title: `Title of ${id}`, prerequisites: ["a thing"], actions: ["do it"], outcomes: ["it is done"], tests: [{ file: `src/${id}.test.ts`, title: `${id} works` }], paths: [`src/${id}`], gaps: [], ...fields,
});

const ended = (id: string, status: string, message?: string): TestResult => ({ testPath: `src/${id}.test.ts`, fullName: `${id} works`, status, ...(message !== undefined && { errors: [{ message }] }) });

const HEAD = "1111111111111111";
const OLD = "2222222222222222";
const AT = "2027-01-01T00:00:00.000Z";

/** What the made-up machine holds: the runner's results, the files, the checkout and what changed in it. */
type World = { tests: readonly TestResult[] | null; dirty: boolean; changed: readonly string[]; files: Map<string, string>; ran: Array<Readonly<{ files: readonly string[]; fault: string | null }>>; asked: string[] };

const worldOf = (fields: Partial<World> = {}): World => ({ tests: [], dirty: false, changed: [], files: new Map(), ran: [], asked: [], ...fields });

const hostOf = (world: World): JourneyHost => ({
  runTests: (files, fault) => {
    world.ran.push({ files, fault });
    return { tests: world.tests, output: "the runner fell over" };
  },
  head: () => ({ revision: HEAD, dirty: world.dirty }),
  changedSince: (revision, paths) => {
    world.asked.push(revision);
    return paths.some((path) => world.changed.includes(path));
  },
  now: () => new Date(AT),
  read: (path) => world.files.get(path) ?? null,
  write: (path, text) => void world.files.set(path, text),
});

const run = (world: World, journeys: readonly Journey[], options: Partial<JourneyOptions> = {}): JourneyCommandResult => journeysCommand(journeys, { only: [], fault: null, out: "/out", ...options }, hostOf(world));

const resultsOf = (world: World): Results => JSON.parse(present(world.files.get("/out/results.json"), "the results file")) as Results;

const found = (world: World, id: string): JourneyResult => present(resultsOf(world).journeys.find((result) => result.id === id), id);

const reportIn = (world: World): string => present(world.files.get("/out/report.md"), "the report");

/** Writes earlier results, as a run before this one would have left them. */
function earlier(world: World, records: ReadonlyArray<Partial<JourneyResult> & Readonly<{ id: string }>>): World {
  const journeys = records.map((record) => ({ state: "passed", reason: "", lastVerified: { revision: OLD, dirty: false, at: "then" }, isRunNow: true, isFailing: false, isFaulted: false, ...record }));
  world.files.set("/out/results.json", JSON.stringify({ revision: OLD, dirty: false, at: "then", journeys }));
  return world;
}

test("a journey whose every test passed is passed, verified at this revision and time, and the command exits 0", () => {
  const world = worldOf({ tests: [ended("A", "pass"), ended("B", "pass")] });
  const answer = run(world, [journey("A"), journey("B")]);
  assert.equal(answer.code, 0);
  assert.equal(answer.stderr, "");
  assert.equal(answer.stdout, "journeys: 2 passed, 0 failed, 0 skipped, 0 stale, 0 unverified\nreport: /out/report.md\n");
  assert.deepEqual(found(world, "A").lastVerified, { revision: HEAD, dirty: false, at: AT });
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
  assert.deepEqual(world.ran, []);
  assert.match(reportIn(world), /^Coverage gaps:\n- nothing drives it$/m);
});

test("--only runs that journey alone; another stays passed while its paths are unchanged and is stale once one changed", () => {
  const world = earlier(worldOf({ tests: [ended("A", "pass")], changed: ["src/C"] }), [{ id: "B" }, { id: "C" }]);
  const answer = run(world, [journey("A"), journey("B"), journey("C"), journey("D")], { only: ["A"] });
  assert.equal(answer.code, 0);
  assert.deepEqual(world.ran, [{ files: ["src/A.test.ts"], fault: null }]);
  assert.deepEqual(["B", "C", "D"].map((id) => found(world, id).state), ["passed", "stale", "unverified"]);
  assert.equal(found(world, "C").reason, "a path it depends on changed since it passed at 222222222");
  assert.match(reportIn(world), /^## Stale \(1\)\n\n- C Title of C: /m);
});

test("a pass at this very revision is not asked about, unless the checkout has changes now", () => {
  const at = { lastVerified: { revision: HEAD, dirty: false, at: "then" } };
  const clean = earlier(worldOf({ changed: ["src/B"] }), [{ id: "B", ...at }]);
  run(clean, [journey("A"), journey("B")], { only: ["A"] });
  assert.deepEqual([found(clean, "B").state, clean.asked], ["passed", []]);
  const dirty = earlier(worldOf({ changed: ["src/B"], dirty: true }), [{ id: "B", ...at }]);
  run(dirty, [journey("A"), journey("B")], { only: ["A"] });
  assert.deepEqual([found(dirty, "B").state, dirty.asked], ["stale", [HEAD]]);
});

test("a pass made with uncommitted changes proves no revision, so it is stale when not run again", () => {
  const world = earlier(worldOf(), [{ id: "B", lastVerified: { revision: HEAD, dirty: true, at: "then" } }]);
  run(world, [journey("A"), journey("B")], { only: ["A"] });
  assert.equal(found(world, "B").reason, "it last passed at 111111111 with uncommitted changes, which no revision holds");
});

test("a journey that failed at its last run is not carried as passed, through a later run that leaves it out or skips it", () => {
  const journeys = [journey("A"), journey("B")];
  const world = earlier(worldOf({ tests: [ended("B", "fail", "no")] }), [{ id: "B" }]);
  run(world, journeys, { only: ["B"] });
  world.tests = [ended("A", "pass")];
  assert.equal(run(world, journeys, { only: ["A"] }).code, 0, "a failure of an earlier run does not fail this one");
  assert.equal(found(world, "B").state, "unverified");
  world.tests = [ended("B", "skip")];
  run(world, journeys, { only: ["B"] });
  world.tests = [ended("A", "pass")];
  run(world, journeys, { only: ["A"] });
  assert.equal(found(world, "B").state, "unverified");
  world.tests = [ended("B", "pass")];
  run(world, journeys, { only: ["B"] });
  world.tests = [ended("A", "pass")];
  run(world, journeys, { only: ["A"] });
  assert.equal(found(world, "B").state, "passed");
});

test("--fault passes the journey to the tests, and the command that repeats its failure carries it", () => {
  const world = worldOf({ tests: [ended("A", "fail", "wedged"), ended("B", "fail", "no")] });
  const answer = run(world, [journey("A", { fault: "a worker wedges" }), journey("B")], { fault: "A" });
  assert.deepEqual(world.ran.map(({ fault }) => fault), ["A"]);
  assert.match(answer.stdout, /repeat: node scripts\/journeys\/run\.ts --only A --fault A$/m);
  assert.match(answer.stdout, /repeat: node scripts\/journeys\/run\.ts --only B$/m);
});

test("an unknown journey, a fault on a journey with none, and a fault --only leaves out are refused before anything runs", () => {
  const journeys = [journey("A", { fault: "breaks" }), journey("B")];
  const refusals: ReadonlyArray<readonly [Partial<JourneyOptions>, string]> = [
    [{ only: ["Z"] }, "journeys: no journey Z; the journeys are A, B\n"],
    [{ fault: "Y" }, "journeys: no journey Y; the journeys are A, B\n"],
    [{ fault: "B" }, "journeys: B has no fault to inject; --fault takes A\n"],
    [{ fault: "A", only: ["B"] }, "journeys: --fault A breaks a journey that --only leaves out\n"],
  ];
  for (const [options, stderr] of refusals) {
    const world = worldOf();
    assert.deepEqual(run(world, journeys, options), { stdout: "", stderr, code: 2 });
    assert.deepEqual([world.ran, world.files.size], [[], 0]);
  }
  assert.equal(run(worldOf({ tests: [ended("A", "pass")] }), journeys, { fault: "A", only: ["A"] }).code, 0);
});

test("earlier results that cannot be read are said, and nothing is carried over", () => {
  const world = worldOf({ tests: [ended("A", "pass")], files: new Map([["/out/results.json", "{ torn"]]) });
  const answer = run(world, [journey("A"), journey("B")], { only: ["A"] });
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
