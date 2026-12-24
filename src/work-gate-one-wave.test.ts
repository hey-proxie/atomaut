// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is never reached: the code host is the in-memory one, every read is handed a fake `run` that notes the call it is asked, and the batch is a fake that notes what it was handed.
/**
 * Nothing here is GitHub's wire format: the code host is the in-memory one, which ignores the run it is handed, so a read that goes through run is made to say so with a stand-in call.
 * The two readers' calls go out as one wave because neither needs the other's answer, so the wave costs the slower of the two instead of their sum.
 * The main-ordering test reads the readers after the outage check, so an outage tick does not ask more refused questions.
 */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { homeProjectDeclaration } from "./project/project-config.ts";
import { readLanesAfterOutageCheck, readOtherScopes } from "./work-gate.ts";
import { readTrackerLanes } from "./work-gate/tick.ts";
import { scopesOf } from "./work-gate/vocabulary.ts";
import { workGateSource } from "./lib/work-gate-source.ts";
import { forgetActivation, substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";

type Lane = ReturnType<typeof readOtherScopes>[number];
type Call = { args: string[], repo: string | undefined };
type Answer = { stdout: string } | { failed: true, stdout: string, stderr: string, status: number | null };

/** The other declared code repositories, taken from the declaration, so a third one is covered the day it is declared. */
const OTHER_CODE = scopesOf([homeProjectDeclaration()]).filter((scope) => scope.key !== "" && scope.code !== null);
const TRACKER_CALL = "fake-rows";
const REPOSITORY_CALL = "fake-open-pull-list";
const isTrackerCall = ({ args }: Call) => args[0] === TRACKER_CALL;
const isRepositoryCall = ({ args, repo }: Call) => args[0] === REPOSITORY_CALL && repo !== undefined;

/** The code host the gate asks: its lists of a tracker's rows are made to go through the `run` they are handed, as the stand-in call `fake-rows <read> <label>`, and answer from its (empty) world. */
function hostReadingThroughRun() {
  const host = createFakeCodeHost();
  const rows = host.rows as unknown as Record<string, (request: { label?: string; run: (args: string[]) => string }) => unknown>;
  for (const read of ["readRowsByLabel", "openRowsOf"]) {
    const ownRead = rows[read];
    rows[read] = (request) => {
      request.run([TRACKER_CALL, read, request.label ?? ""]);
      return ownRead(request);
    };
  }
  return host;
}

beforeEach(() => substituteCodeHost(hostReadingThroughRun()));
afterEach(() => forgetActivation());

/**
 * The `run` the gate hands its readers: one call at a time, noted.
 * @param seen the list each call is noted in
 */
function sequentialRun(seen: Call[]) {
  return (args: string[], repo?: string) => { seen.push({ args, repo }); return answerOf({ args, repo }); };
}

/**
 * What the run answers per call: a pull request named for its repository, so a lane that reads another repository's answer is visible; a tracker's list asks and is answered by the world.
 * @param call the call asked
 * @param call.args the arguments it was given
 * @param call.repo the repository it names, if any
 */
function answerOf({ args, repo }: Call): string {
  if (args[0] === REPOSITORY_CALL) return JSON.stringify([{ number: (repo ?? "primary").length, isDraft: false, headRefOid: "abc", statusCheckRollup: [],
    author: { login: "x" }, comments: [], labels: [], files: [], changedFiles: 0, body: "", reviewDecision: "" }]);
  return "[]";
}

/**
 * A batch that answers as answerOf does, refuses the calls the refuse predicate names, and notes every call it was handed, one entry per batch.
 * @param batches the list each batch is noted in
 * @param refuse which calls are refused
 */
function fakeBatch(batches: Call[][], refuse: (call: Call) => boolean = () => false) {
  return (calls: Call[]): Answer[] => {
    batches.push(calls);
    return calls.map((call) => (refuse(call) ? { failed: true as const, stdout: "", stderr: "refused", status: 1 } : { stdout: answerOf(call) }));
  };
}

test("POSITIVE CONTROL: the declaration holds at least two other code repositories, so 'one wave' joins more than one reader's calls", () => {
  assert.ok(OTHER_CODE.length >= 2, `the declared other code repositories: ${OTHER_CODE.map((scope) => scope.key).join(", ")}`);
});

test("CONTROL: a run handed in is not batched -- its calls arrive one at a time, tracker's first, as before", () => {
  const seen: Call[] = [];
  const lanes = readLanesAfterOutageCheck(sequentialRun(seen));
  assert.ok(seen.some(isTrackerCall) && seen.some(isRepositoryCall), "both readers' calls reached the run");
  assert.deepEqual((lanes.otherScopes as Lane[]).map(({ scope }) => scope.key), scopesOf([homeProjectDeclaration()]).filter((s) => s.key !== "").map((s) => s.key));
});

test("the tracker's calls and every other repository's arrive in ONE batch, and nothing the rehearsal named reached the run on its own", () => {
  const batches: Call[][] = [];
  const through: Call[] = [];
  readLanesAfterOutageCheck(sequentialRun(through), fakeBatch(batches));
  assert.equal(batches.length, 1, "ONE batch for both readers");
  assert.ok(batches[0].some(isTrackerCall), "the tracker lanes are in it");
  assert.ok(batches[0].filter(isRepositoryCall).length >= OTHER_CODE.length, "and every other code repository's list");
  assert.deepEqual(through.filter((call) => batches[0].some((asked) => JSON.stringify(asked) === JSON.stringify(call))), [], "none of them was asked again");
});

test("what the readers return is what they returned asked one after the other", () => {
  const sequentialTracker = readTrackerLanes(sequentialRun([]));
  const sequentialScopes = readOtherScopes(sequentialRun([]));
  const together = readLanesAfterOutageCheck(sequentialRun([]), fakeBatch([]));
  const { otherScopes, ...tracker } = together;
  assert.deepEqual(tracker, sequentialTracker);
  assert.deepEqual(otherScopes, sequentialScopes);
});

test("a refused repository is that lane's null beside the answers of the others and of the tracker (#1286)", () => {
  const [refused] = OTHER_CODE;
  const { otherScopes, ...tracker } = readLanesAfterOutageCheck(sequentialRun([]),
    fakeBatch([], (call) => call.repo !== undefined && call.args[0] === REPOSITORY_CALL && call.repo.endsWith(refused.code!.repo.split("/")[1])));
  const refusedLane = (otherScopes as Lane[]).find(({ scope }) => scope.key === refused.key)!;
  assert.equal(refusedLane.read.prs, null, "the refused lane says so");
  assert.ok((otherScopes as Lane[]).filter(({ scope }) => scope.key !== refused.key && scope.code !== null).every(({ read }) => Array.isArray(read.prs)), "the others are read");
  assert.deepEqual(tracker, readTrackerLanes(sequentialRun([])), "and the tracker's lanes are untouched");
});

test("`main` asks through this reader AFTER the outage check, and asks neither reader on its own", () => {
  const source = workGateSource();
  const main = source.slice(source.indexOf("\nfunction main() {"));
  const outageAt = main.indexOf("cannotAskExit({");
  const waveAt = main.indexOf("readLanesAfterOutageCheck(");
  assert.ok(outageAt > 0, "the outage check (`cannotAskExit`) is still in `main`");
  assert.ok(waveAt > outageAt, "and the one wave is asked after it");
  assert.doesNotMatch(main, /readTrackerLanes\(\)|readOtherScopes\(\)/, "neither reader is asked alone");
});
