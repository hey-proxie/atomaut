/** Guards that run a conformance check only when the probe names what the check needs: a change, a wrapper's inputs, a check's address, a head to claim, or a repositories group the host has. */

import { present } from "../../../lib/present.ts";
import type { Subject } from "../rows-support.types.ts";
import type { Conditional } from "../suite.types.ts";
import type { GuardedRun, NamesChange, NamesCheck, NamesClaim, NamesRepositories, NamesWrapper } from "./probe-guards.types.ts";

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
