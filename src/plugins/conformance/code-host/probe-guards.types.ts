/** Types of the guards that run a conformance check only when the probe names what the check needs. */

import type { ChangeRef, CodeHost, WrapperInputs } from "../../contracts/code-host.ts";
import type { Subject } from "../rows-support.types.ts";
import type { CodeHostProbe } from "./probe.types.ts";

/** A check body that runs with the subject widened by what its guard has shown the probe names. */
export type GuardedRun<Extra> = (subject: Subject & Extra) => unknown;

/** The change a guarded check was shown the probe names. */
export type NamesChange = { change: ChangeRef };

/** The wrapper inputs a guarded check was shown the probe names. */
export type NamesWrapper = { inputs: WrapperInputs };

/** The check address a guarded check was shown the probe names. */
export type NamesCheck = { check: NonNullable<CodeHostProbe["check"]> };

/** The head to claim a guarded check was shown the probe names. */
export type NamesClaim = { claim: NonNullable<CodeHostProbe["claim"]> };

/** The repositories group a guarded check was shown the host has. */
export type NamesRepositories = { repositories: NonNullable<CodeHost["repositories"]> };
