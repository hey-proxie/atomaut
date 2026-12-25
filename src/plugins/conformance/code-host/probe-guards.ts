/** Guards that run a conformance check only when the probe names what the check needs: a change, a wrapper's inputs, a check's address, a head to claim, or a repositories group the host has. */

import type { ChangeRef, CodeHost, WrapperInputs } from "../../contracts/code-host.ts";
import type { Subject } from "../rows-support.types.ts";
import type { Conditional } from "../suite.types.ts";
import type { CodeHostProbe } from "./probe.ts";

export const withChange = (reason: string, run: (subject: Subject & { change: ChangeRef }) => unknown): Conditional<Subject> => ({
  applies: ({ probe }) => probe.change !== undefined, reason: `the probe names no change, so ${reason}`, run: (subject) => run({ ...subject, change: subject.probe.change! }),
});

export const withWrapper = (reason: string, run: (subject: Subject & { inputs: WrapperInputs }) => unknown): Conditional<Subject> => ({
  applies: ({ host, probe }) => host.wrapper !== undefined && probe.wrapper !== undefined, reason: `the code host has no wrapper or the probe names no inputs for one, so ${reason}`, run: (subject) => run({ ...subject, inputs: subject.probe.wrapper! }),
});

export const withCheck = (reason: string, run: (subject: Subject & { check: NonNullable<CodeHostProbe["check"]> }) => unknown): Conditional<Subject> => ({
  applies: ({ probe }) => probe.check !== undefined, reason: `the probe names no check, so ${reason}`, run: (subject) => run({ ...subject, check: subject.probe.check! }),
});

export const withClaim = (reason: string, run: (subject: Subject & { claim: NonNullable<CodeHostProbe["claim"]> }) => unknown): Conditional<Subject> => ({
  applies: ({ probe }) => probe.claim !== undefined, reason: `the probe names no head to claim, so ${reason}`, run: (subject) => run({ ...subject, claim: subject.probe.claim! }),
});

export const withRepositories = (reason: string, run: (subject: Subject & { repositories: NonNullable<CodeHost["repositories"]> }) => unknown): Conditional<Subject> => ({
  applies: ({ host }) => host.repositories !== undefined, reason: `the code host has no repositories group, which is optional (contract 1.14), so ${reason}`, run: (subject) => run({ ...subject, repositories: subject.host.repositories! }),
});
