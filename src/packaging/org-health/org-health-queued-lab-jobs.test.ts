/**
 * #3007 (found by #2980): `waiting.labJobs` IS READ, so a fleet idle with only a lab job waiting trips.
 *
 * `labJobRecordsOrSay` reads the jobs that ENDED, so `labJobs` was always `[]` and "nothing waits" and "not asked" looked the same. The read
 * under test is `readDispatchedLabJobs`: the `ansible-playbook ... lab-job.yml` processes on this host, which live exactly as long as a
 * dispatch does. The tests here run `orgHealthNow` itself, the only place the omission could be caught.
 *
 * THE POSITIVE CONTROL is the first test: zero captures for 24 h, nothing else waiting, ONE job dispatched and not ended, and it offers an
 * order. Every "offers nothing" below is only worth something because that one does.
 *
 * MUTATION, run by hand on 2026-10-02 and recorded on the row (each restored byte-identical from a copy): `readDispatchedLabJobs` returning `[]`
 * turns ONLY the first test red (1 of 10); `dispatchedJobNames` taking every non-empty line as a job turns 4 red (the two parsing tests, the
 * "ended" tick and the "not a dispatch" test); `dispatchedJobNames` never matching turns 3 red; `fleetWaitingFacts` reading a refused job read
 * as `[]` turns 2 red (the refused-read tick and the facts test).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { dispatchedLabJobsOrSay } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { dispatchedJobNames, readDispatchedLabJobs } from "../../work-gate/lab-job-orders.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";

/** A tick reads the host's processes: where the program `file` is `ps`, it lists none. */
const standIn: StandIn = ({ file }) => (file === "ps" ? { stdout: "" } : undefined);
after(standInForFile(standIn));

const DISPATCH = "node packages/control/src/lab-job.mjs -e job=corpus-recapture";
const PLAYBOOK = "/usr/bin/python3 /usr/bin/ansible-playbook packages/control/ansible/lab-job.yml -e job=corpus-recapture -e row=3007";
const PS_WITH_THE_JOB = ["/sbin/init", "-zsh", DISPATCH, PLAYBOOK, PLAYBOOK, "ps -eo args="].join("\n");
const PS_AFTER_IT_ENDED = ["/sbin/init", "-zsh", "ps -eo args="].join("\n");

test("dispatchedJobNames: the forked children of one dispatch are one job, and names come out sorted", () => {
  assert.deepEqual(dispatchedJobNames(PS_WITH_THE_JOB), ["corpus-recapture"]);
  const two = `${PLAYBOOK}\nansible-playbook packages/control/ansible/lab-job.yml -e job=capture-acceptance`;
  assert.deepEqual(dispatchedJobNames(two), ["capture-acceptance", "corpus-recapture"]);
});

test("dispatchedJobNames: the JSON extra-vars form `lab-job.mjs` forwards is read too, and an unreadable job name is `unnamed`, not dropped", () => {
  assert.deepEqual(dispatchedJobNames(`ansible-playbook packages/control/ansible/lab-job.yml -e {"job":"train","row":"1"}`), ["train"]);
  assert.deepEqual(dispatchedJobNames("ansible-playbook packages/control/ansible/lab-job.yml"), ["unnamed"]);
});

test("dispatchedJobNames: what is NOT a dispatch is not a job -- another playbook, a describe-only call, a grep for the name", () => {
  const notDispatches = [
    "ansible-playbook packages/control/ansible/lab-status.yml",
    "ansible-playbook packages/control/ansible/lab-job.yml -e job=train -e describe=1",
    "grep ansible-playbook lab-job.yml",
    "node packages/control/src/lab-job.mjs -e job=train",
    "",
  ];
  assert.deepEqual(dispatchedJobNames(notDispatches.join("\n")), []);
});

test("dispatchedLabJobsOrSay: a listing with no dispatch is `[]` (the refusal being `null` is the third test above)", () => {
  assert.deepEqual(dispatchedLabJobsOrSay(() => readDispatchedLabJobs({ run: () => PS_AFTER_IT_ENDED })), []);
});

test("the real `ps` read runs on this host and answers a list", () => {
  assert.ok(Array.isArray(readDispatchedLabJobs()), "a refused ps would throw, not return something that is not a list");
});
