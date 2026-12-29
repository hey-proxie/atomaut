/** Types of the guards that run a conformance check only when the probe names what the check needs. */

import type { ChangeRef, CodeHost, WrapperInputs } from "../../contracts/code-host.ts";
import type { Offering } from "../../has-features.types.ts";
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

/** The code host a guarded check was shown has the optional operation `Feature`, so the check may call that one and no other optional one. */
export type OffersFeature<Feature extends keyof CodeHost> = { host: Offering<CodeHost, Feature> };

/** What a guarded check was shown the probe gives under `Detail`. */
export type GivesDetail<Detail extends keyof CodeHostProbe> = { given: NonNullable<CodeHostProbe[Detail]> };

/** The names of the optional operation a check calls and of the probe's detail it asks about. */
export type FeatureNeeds<Feature extends keyof CodeHost, Detail extends keyof CodeHostProbe> = Readonly<{ feature: Feature; detail: Detail }>;
