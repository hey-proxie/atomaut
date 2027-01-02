/** The checks of a red default branch, a merge queue's failure and the hold from the queue. */

import { present } from "../../../../lib/present.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect, isObject, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import { withFeature } from "../probe-guards.ts";
import { rejects } from "./refusals.ts";

export const QUEUE_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "readDefaultBranchRed answers the checks failing on a default branch's head, and null for a repository it cannot read": withFeature("readDefaultBranchRed", "the code host has no readDefaultBranchRed, which is optional (contract 1.13)", async ({ host, probe }) => {
    const red = await host.readDefaultBranchRed(probe.repository);
    expect(red === null || (isObject(red) && isString(red.branch) && isString(red.head) && Array.isArray(red.failing) && red.failing.every(isString) && (red.passing === undefined || (Array.isArray(red.passing) && red.passing.every(isString)))), `readDefaultBranchRed(${probe.repository}) must read { branch, head, failing, passing? } or be null`);
    expect(await host.readDefaultBranchRed("not a repository") === null, "readDefaultBranchRed must answer null for what it cannot read: null is never 'nothing is red'");
  }),
  "readQueueFailure answers null for what it cannot read, and reads the failing job behind a removal": withFeature("readQueueFailure", "the code host has no readQueueFailure, which is optional (contract 1.21)", async ({ host, probe }) => {
    expect(await host.readQueueFailure(probe.missing, "0".repeat(40)) === null, "readQueueFailure must answer null for what it cannot read: null is never 'no job failed'");
    expect(await host.readQueueFailure(probe.pull, "0".repeat(40)) === null, "readQueueFailure must answer null for a merge group it holds no run of");
    if (probe.queueFailure === undefined) return;
    const failure = await host.readQueueFailure(probe.pull, probe.queueFailure.groupCommit);
    expect(isObject(failure) && Number.isSafeInteger(failure.runId) && isString(failure.runUrl) && Array.isArray(failure.jobs), `readQueueFailure(${probe.pull}) must read { runId, runUrl, jobs }`);
    expect(failure.jobs.every((job) => isString(job.name) && (job.step === null || isString(job.step)) && isString(job.detailsUrl)), "each job must be { name, step, detailsUrl }");
    expect(failure.jobs.some((job) => job.name === present(probe.queueFailure, "the queue failure named by the probe").job), `readQueueFailure(${probe.pull}) must list the failing job ${probe.queueFailure.job}`);
  }),
  "holdFromQueue puts the hold on a pull request and takes it off, and throws for one it cannot read": withFeature("holdFromQueue", "the code host has no holdFromQueue, which is optional (contract 1.21)", async ({ host, probe }) => {
    expect(await host.holdFromQueue(probe.pull, true) === true, "holdFromQueue(url, true) must answer true once the hold is on");
    expect(await host.holdFromQueue(probe.pull, false) === true, "holdFromQueue(url, false) must answer true once the hold is off");
    expect(await host.holdFromQueue(probe.pull, false) === true, "taking off a hold that is not there must be done, not a refusal");
    expect(await rejects(() => host.holdFromQueue(probe.missing, true)), "holdFromQueue must reject for a pull request it cannot read, never answer as if the hold were on");
  }),
  "labelHoldReason puts a label on a pull request and takes it off, and throws for one it cannot read": withFeature("labelHoldReason", "the code host has no labelHoldReason, which is optional (contract 5.22)", async ({ host, probe }) => {
    const label = "waits for review";
    expect(await host.labelHoldReason(probe.pull, { put: label }) === true, "labelHoldReason must answer true once the label is on");
    expect(await host.labelHoldReason(probe.pull, { takeOff: [label] }) === true, "labelHoldReason must answer true once the label is off");
    expect(await host.labelHoldReason(probe.pull, { takeOff: [label] }) === true, "taking off a label that is not there must be done, not a refusal");
    expect(await rejects(() => host.labelHoldReason(probe.missing, { put: label })), "labelHoldReason must reject for a pull request it cannot read");
  }),
};
