/** module: HEY-369 -- whether a head's red checks are the description's to mend, with the times of #2759 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { CiJob, CiRun } from "../../plugins/contracts/code-host.ts";
import { BODY_RERUN_START_MS, bodyRedOf, soleRunOf } from "./body-rerun.ts";
import type { Asked, BodyRed } from "./body-rerun.types.ts";
import { BODY_CHECKS_PATH, parseBodyChecks } from "./list.ts";

const listUrl = new URL(`../../../${BODY_CHECKS_PATH}`, import.meta.url);
const list = present(parseBodyChecks(readFileSync(listUrl, "utf8")), "the body checks list read from its file");
const iso = (time: string) => `2026-12-24T${time}Z`;
const at = (time: string) => Date.parse(iso(time));
const EDITED = at("20:34:21");
const RUN_END = at("20:40:31");
const GATE_RED = RUN_END;

/** A job named `name` that failed at `time`, with the steps that failed, `failedSteps`; or one still queued when `time` is null. */
const job = (name: string, time: string | null, failedSteps: readonly string[] = []): CiJob =>
  ({ name, status: time === null ? "queued" : "completed", conclusion: time === null ? null : "failure", queuedAt: null, completedAt: time === null ? undefined : iso(time), failedSteps });
/** A job named `name` that passed at `time`. */
const passed = (name: string, time: string): CiJob => ({ ...job(name, time), conclusion: "success" });
const TITLES = job("test-titles", "20:34:03");
const GATE = job("gate", "20:40:31");
const runOf = (jobList: readonly CiJob[], status: CiRun["status"] = "completed"): CiRun => ({ status, conclusion: status === "completed" ? "failure" : null, url: "u", name: "ci", jobs: null, jobList });
const failure = (name: string, run = 51_662_316_765) => ({ name, detailsUrl: `https://github.com/o/r/actions/runs/${run}/job/1` });


const redOf = ({ names = ["test-titles", "gate"], jobs = [TITLES, GATE], status, editedAt = EDITED, now = RUN_END + 7000 }: Asked = {}): BodyRed =>
  bodyRedOf({ list, feedback: { failures: names.map((name) => failure(name)), failedAt: GATE_RED, bodyEditedAt: editedAt }, run: runOf(jobs, status), now });
const stateOf = (asked?: Asked) => redOf(asked).state;
const namedIn = (red: BodyRed) => (red.state === "other" ? [] : red.checks.map((check) => check.job));

test("HEY-369: red then edited is waiting, while the run goes on and once it has ended, `gate` failing after the edit included", () => {
  assert.equal(stateOf({ names: ["test-titles"], jobs: [TITLES, job("gate", null)], status: "in_progress", now: EDITED }), "waiting");
  assert.equal(stateOf(), "waiting");
});

test("HEY-369: a rerun that is red again is red on the description, since its check ended after the edit", () => {
  const red = redOf({ jobs: [job("test-titles", "20:41:00"), job("gate", "20:45:00")], now: at("20:45:01") });
  assert.deepEqual([red.state, namedIn(red)], ["unedited", ["test-titles"]]);
});

test("HEY-369: no edit is unedited, and only the checks that failed since the last edit are named", () => {
  assert.equal(stateOf({ editedAt: "never" }), "unedited");
  const since = redOf({ names: ["test-titles", "changeset / changeset-required"], jobs: [TITLES, job("changeset / changeset-required", "20:35:00")] });
  assert.deepEqual([since.state, namedIn(since)], ["unedited", ["changeset / changeset-required"]]);
});

test("HEY-369: the Closes check is its step of `suite (1)`, and a `suite (1)` red in another step is another red", () => {
  const closes = job("suite (1)", "20:34:03", ["The declared Closes matches what GitHub will actually close"]);
  assert.equal(stateOf({ names: ["suite (1)", "gate"], jobs: [closes, GATE] }), "waiting");
  const tests = job("suite (1)", "20:34:03", ["The tool's suite under rstest"]);
  assert.equal(stateOf({ names: ["suite (1)", "gate"], jobs: [tests, GATE] }), "other");
});

test("HEY-369: edited with another red check is another red: in the run, in the rollup, or of another run", () => {
  assert.equal(stateOf({ names: ["test-titles", "lint"], jobs: [TITLES, job("lint", "20:35:00"), GATE] }), "other");
  assert.equal(stateOf({ jobs: [TITLES, job("lint", "20:35:00"), GATE] }), "other", "red in the run though the rollup does not name it yet");
  assert.equal(soleRunOf([failure("test-titles"), failure("gate", 2)]), null);
  assert.equal(soleRunOf([{ name: "gate", detailsUrl: null }]), null);
  assert.equal(soleRunOf([]), null);
  assert.equal(soleRunOf([failure("test-titles"), failure("gate")]), 51_662_316_765);
});

test("HEY-369: a rerun under way with the old `gate` still red is waiting, and a `gate` red alone otherwise is another red", () => {
  const rerunning = { names: ["gate"], jobs: [job("test-titles", null), job("gate", null)], status: "in_progress" as const };
  assert.equal(stateOf(rerunning), "waiting");
  assert.equal(stateOf({ ...rerunning, editedAt: "never" }), "other");
  assert.equal(stateOf({ names: ["gate"], jobs: [GATE] }), "other", "the run has completed");
});

test("HEY-680: a run that was ended is rerun whole, so a job the list does not name running again is still waiting", () => {
  const ended = { names: ["end-test-titles", "gate"], jobs: [job("suite (2)", null), job("test-titles", null)], status: "in_progress" as const };
  assert.equal(stateOf(ended), "waiting");
  assert.equal(stateOf({ ...ended, editedAt: "never" }), "other");
  assert.equal(stateOf({ ...ended, jobs: [GATE], status: "completed" }), "other");
});

test("HEY-369: a rerun of a job the list does not name is another red, however long ago the description was edited", () => {
  const carried = passed("lint", "20:36:00");
  const rerunning = (suite: CiJob) => stateOf({ names: ["gate"], jobs: [carried, suite, job("gate", null)], status: "in_progress" });
  assert.equal(rerunning(job("suite (2)", null)), "other", "still to run");
  assert.equal(rerunning(passed("suite (2)", "20:45:00")), "other", "ended since the red `gate`");
  assert.equal(rerunning(passed("test-titles", "20:41:30")), "waiting", "a listed one, beside jobs carried over");
});

test("HEY-369: a fork's pull request is never watched: edited, it is not-rerun at once, and a rerun under way is another red", () => {
  const fork = { failures: [failure("test-titles")], failedAt: RUN_END, bodyEditedAt: EDITED, fromFork: true };
  assert.equal(bodyRedOf({ list, feedback: fork, run: runOf([TITLES]), now: RUN_END }).state, "not-rerun");
  const rerunning = runOf([job("test-titles", null), job("gate", null)], "in_progress");
  assert.equal(bodyRedOf({ list, feedback: { ...fork, failures: [failure("gate")] }, run: rerunning, now: RUN_END }).state, "other");
});

test("HEY-369: with no rerun started within the limit of the run's end it is not-rerun, on both sides of the limit", () => {
  assert.equal(stateOf({ now: RUN_END + BODY_RERUN_START_MS - 1 }), "waiting");
  assert.equal(stateOf({ now: RUN_END + BODY_RERUN_START_MS }), "not-rerun");
});

test("HEY-369: an edit made long after the run ended has the limit from the edit", () => {
  const editedAt = RUN_END + 60 * 60_000;
  assert.equal(stateOf({ editedAt, now: editedAt + BODY_RERUN_START_MS - 1 }), "waiting");
  assert.equal(stateOf({ editedAt, now: editedAt + BODY_RERUN_START_MS }), "not-rerun");
});

test("HEY-369: a fact the host does not give is another red, never nothing to do", () => {
  assert.equal(stateOf({ jobs: [{ ...TITLES, completedAt: undefined }, GATE] }), "other");
  assert.equal(stateOf({ names: ["suite (1)"], jobs: [{ ...job("suite (1)", "20:34:03"), failedSteps: undefined }] }), "other");
  assert.equal(bodyRedOf({ list, feedback: { failures: [failure("test-titles")], failedAt: RUN_END }, run: runOf([TITLES]), now: RUN_END }).state, "other", "no edit time told");
});

test("HEY-369: a text that is no list is read as none", () => {
  for (const text of ["", "{}", "{\"checks\":[],\"follows\":[]}", "{\"checks\":[{\"job\":\"a\"}],\"follows\":[]}", "{\"checks\":[{\"job\":\"a\",\"add\":\"b\"}]}"]) assert.equal(parseBodyChecks(text), null, text);
});
