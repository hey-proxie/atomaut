/** Guards that run a conformance check only when the probe names what the check needs: a change, a wrapper's inputs, a check's address, a head to claim, or a repositories group or an optional operation the host has. */

import { present } from "../../../lib/present.ts";
import type { CodeHost } from "../../contracts/code-host.types.ts";
import { hasFeatures } from "../../has-features.ts";
import type { Subject } from "../rows-support.types.ts";
import { expect } from "../suite.ts";
import type { Conditional } from "../suite.types.ts";
import type { CodeHostProbe } from "./probe.types.ts";
import type { FeatureNeeds, GivesDetail, GuardedRun, NamesChange, NamesCheck, NamesClaim, NamesRepositories, NamesWrapper, OffersFeature } from "./probe-guards.types.ts";

export const withChange = (reason: string, run: GuardedRun<NamesChange>): Conditional<Subject> => ({
  applies: ({ probe }) => probe.change !== undefined, reason: `the probe names no change, so ${reason}`, run: (subject) => run({ ...subject, change: present(subject.probe.change, "the change the probe names") }),
});

export const withWrapper = (reason: string, run: GuardedRun<NamesWrapper>): Conditional<Subject> => ({
  applies: ({ host, probe }) => host.wrapper !== undefined && probe.wrapper !== undefined, reason: `the code host has no wrapper or the probe names no inputs for one, so ${reason}`, run: (subject) => run({ ...subject, inputs: present(subject.probe.wrapper, "the wrapper inputs the probe names") }),
});

export const withCheck = (reason: string, run: GuardedRun<NamesCheck>): Conditional<Subject> => ({
  applies: ({ probe }) => probe.check !== undefined, reason: `the probe names no check, so ${reason}`, run: (subject) => run({ ...subject, check: present(subject.probe.check, "the check the probe names") }),
});

export const withClaim = (reason: string, run: GuardedRun<NamesClaim>): Conditional<Subject> => ({
  applies: ({ probe }) => probe.claim !== undefined, reason: `the probe names no head to claim, so ${reason}`, run: (subject) => run({ ...subject, claim: present(subject.probe.claim, "the claimed head the probe names") }),
});

export const withRepositories = (reason: string, run: GuardedRun<NamesRepositories>): Conditional<Subject> => ({
  applies: ({ host }) => host.repositories !== undefined, reason: `the code host has no repositories group, which is optional (contract 1.14), so ${reason}`, run: (subject) => run({ ...subject, repositories: present(subject.host.repositories, "the repositories group of the code host") }),
});

/**
 * A check of the optional operation `feature` that also needs what the probe may give under `detail`, which `run` gets as `given`.
 * @param needs the names of the optional operation and of the probe's detail
 * @param needs.feature the name of the optional operation
 * @param needs.detail the name of the probe's detail
 * @param reason why the check does not run where the operation or the detail is missing
 * @param run the check, given a host that has the operation
 */
export function withFeatureGiven<Feature extends keyof CodeHost, Detail extends keyof CodeHostProbe>({ feature, detail }: FeatureNeeds<Feature, Detail>, reason: string, run: GuardedRun<OffersFeature<Feature> & GivesDetail<Detail>>): Conditional<Subject> {
  const offered = withFeature(feature, reason, (subject) => run({ ...subject, given: present(subject.probe[detail], `the ${detail} the probe names`) }));
  return { ...offered, applies: (subject) => offered.applies(subject) && subject.probe[detail] !== undefined };
}

/**
 * A check of the optional operation `feature`, run only when the host has it.
 * @param feature the name of the optional operation
 * @param reason why the check does not run where the operation is missing
 * @param run the check, given a host that has the operation
 */
export function withFeature<Feature extends keyof CodeHost>(feature: Feature, reason: string, run: GuardedRun<OffersFeature<Feature>>): Conditional<Subject> {
  return {
    applies: ({ host }) => typeof host[feature] === "function",
    reason,
    run: (subject) => {
      const { host } = subject;
      expect(hasFeatures(host, feature), reason);
      return run({ ...subject, host });
    },
  };
}
