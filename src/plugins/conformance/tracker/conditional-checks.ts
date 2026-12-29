// @ts-check
/** How a tracker check says what it needs: the optional operations and probe keys without which it is skipped, and the two assertions on a promise the checks share. */

import type { TicketSource } from "../../contracts/tracker.types.ts";
import { expect } from "../suite.ts";
import type { Conditional } from "../suite.types.ts";
import type { Subject } from "../tracker.types.ts";
import type { AsyncAttempt, FeatureCheck, FeaturedSubject, FeatureRun } from "./conditional-checks.types.ts";

/**
 * A check of the one optional feature `name`, skipped for a tracker that has none.
 * @param name the feature the check calls
 * @param run the check, given a subject whose source has the feature
 */
export const optional = <Feature extends keyof TicketSource>(name: Feature, run: FeatureRun<Feature>): Conditional<Subject> => needing({ features: [name], reason: `the tracker has no ${name}, which is optional`, run });

/**
 * A check that applies where the source has every one of the features it calls, and the probe names the seed it needs.
 * @param check the check with what it needs and why it is skipped
 */
export const needing = <Feature extends keyof TicketSource>(check: FeatureCheck<Feature>): Conditional<Subject> => ({
  applies: (subject) => hasOptional(subject, check.features) && (check.seed === undefined || subject.probe[check.seed] !== undefined),
  reason: check.reason,
  run: (subject) => {
    expect(hasOptional(subject, check.features), `the check applies only when the tracker has ${check.features.join(" and ")}`);
    return check.run(subject);
  },
});

/**
 * Whether the subject's source has every one of `features` as a function, and says so in the subject's type.
 * @param subject the tracker under test and its probe
 * @param features the names of the optional features asked for
 */
const hasOptional = <Feature extends keyof TicketSource>(subject: Subject, features: readonly Feature[]): subject is FeaturedSubject<Feature> => features.every((name) => typeof subject.source[name] === "function");

export async function expectMap(promise: Promise<unknown>, what: string): Promise<Map<unknown, unknown>> {
  const value = await promise;
  expect(value instanceof Map, `${what} must resolve a Map`);
  return value;
}

/** Whether `attempt` throws. */
export async function throws(attempt: AsyncAttempt): Promise<boolean> {
  try {
    await attempt();
    return false;
  } catch {
    return true;
  }
}
