/** The checks of a stacked pull request's merge. */

import type { Subject } from "../../rows-support.types.ts";
import { expect, isObject, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import { withFeature, withFeatureGiven } from "../probe-guards.ts";
import { rejects } from "./refusals.ts";

export const STACK_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "stackMergeFactsOf answers null for a pull request it cannot read, and says a pull request in no stack is not stacked": withFeature("stackMergeFactsOf", "the code host has no stackMergeFactsOf, which is optional (contract 1.16)", async ({ host, probe }) => {
    expect(await host.stackMergeFactsOf(probe.missing) === null, "stackMergeFactsOf must answer null for a pull request it cannot read: null is never 'it is not in a stack'");
    const facts = await host.stackMergeFactsOf(probe.pull);
    expect(isObject(facts) && facts.stacked === false && isString(facts.base) && isString(facts.defaultBranch) && isString(facts.head) && facts.settled === null && facts.refusal === null,
      `stackMergeFactsOf(${probe.pull}) must read { stacked: false, base, defaultBranch, head, settled: null, refusal: null } for an open pull request in no stack`);
  }),
  "stackMergeFactsOf reads the refusal of the stack merge that the arm bot left on a stacked pull request": withFeatureGiven({ feature: "stackMergeFactsOf", detail: "stackRefusal" }, "the code host has no stackMergeFactsOf (optional, contract 1.16) or the probe names no stacked pull request with a refusal", async ({ host, given }) => {
    const { pull, head, reason } = given;
    const facts = await host.stackMergeFactsOf(pull);
    expect(isObject(facts) && facts.stacked === true && facts.settled === null, `stackMergeFactsOf(${pull}) must read an open pull request in a stack as stacked and not settled`);
    expect(isObject(facts.refusal) && facts.refusal.head === head && isString(facts.refusal.reason) && facts.refusal.reason.includes(reason), `stackMergeFactsOf(${pull}) must read the refusal at ${head} with GitHub's reason`);
  }),
  "requestStackMerge throws when the request is refused, so no caller reads it as made": withFeatureGiven({ feature: "requestStackMerge", detail: "stackRequestRefused" }, "the code host has no requestStackMerge (optional, contract 1.16) or the probe names no request it refuses",
    async ({ host, given }) => expect(await rejects(() => host.requestStackMerge(given)), "requestStackMerge must reject for a request the host refuses: a hand-back that was not made is never done")),
};
