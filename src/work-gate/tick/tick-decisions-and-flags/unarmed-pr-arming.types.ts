/**
 * The types of the arming of green pull requests nothing armed (agent-org#488): the seams the arming read takes, and the readings it is made of.
 */
import type { CanaryState } from "../../../org-health/fleet-build-readings.ts";
import type { readEjections } from "../../causes/pr-ejected.ts";
import type { readArming } from "../../reads.ts";
import type { settleOutsideRefusals } from "../../pr-orders/pr-gate-readings.ts";
import type { ArmingPort } from "../../vocabulary.ts";

/** Where a line about arming is said. */
export type ArmingLog = (line: string) => void;

/** The environment the arming switches are read from. */
export type ArmingEnvironment = Record<string, string | undefined>;

/** The runner the arming reads go through: the arguments of one `gh` call in, its output out. */
export type ArmingRun = (commandArguments: string[]) => string;

/** The arming port of one repository, by `owner/name`. */
export type ArmingPortFor = (scope: string) => ArmingPort;

/** The seams `readArmingOf` takes, bundled so the signature keeps to its one object. */
export type ArmingSeams = {
  scope?: string; run?: ArmingRun; portFor?: ArmingPortFor; env?: ArmingEnvironment; log?: ArmingLog; state?: CanaryState; now?: number;
  refusals?: Partial<Parameters<typeof settleOutsideRefusals>[1]>;
};

/** One candidate pull request that the arming settle did not arm, with why. */
export type WithheldPr = { number: number; why: string; };

/** How many candidates the arming read says are armed, and how many there were. */
export type ArmedCounts = { armed: number; of: number; };

/** The readings of one tick's arming: the candidates, the arming read and the ejection split. */
export type ArmedReading = {
  candidates: number[]; reading: NonNullable<ReturnType<typeof readArming>>; split: NonNullable<ReturnType<typeof readEjections>>;
};

/** The log seam a settle takes, present only when a caller named where to log. */
export type LogSeam = { log?: ArmingLog; };

/** The options `settleUnarmedPrs` takes: the counts, the ports and the seams it settles with. */
export type SettleUnarmedOptions = ArmedCounts & {
  portFor: ArmingPortFor; env?: ArmingEnvironment; log?: ArmingLog; now?: number; scope?: string;
};

/** The unarmed pull requests and the ones the arming settle could not arm, with why. */
export type ArmingOutcome = { left: number[]; tried: WithheldPr[]; };

/** The arguments of `armEachOf`: the unarmed candidates and the seams each is armed with. */
export type ArmEachArguments = { unarmed: number[]; scope: string; portFor: ArmingPortFor; now: number; log: ArmingLog; };

/** The arguments of `armOne`: one pull request and the seams it is armed with. */
export type ArmOneArguments = { number: number; scope: string; portFor: ArmingPortFor; now: number; log: ArmingLog; };

/** The arguments of `armCommandOf`: one pull request, its scope and its arming port. */
export type ArmCommandArguments = { number: number; scope: string; port: ArmingPort; log: ArmingLog; };

/** The arguments of `notArmedSaid`: the pull request the command left unarmed. */
export type NotArmedArguments = { number: number; log: ArmingLog; };

/** The arguments of `armErrorSaid`: the pull request whose arming threw, and the error. */
export type ArmErrorArguments = { number: number; error: unknown; log: ArmingLog; };

/** The arguments of `recordedSuffixOf`: the pull request to record on and the clock it is recorded at. */
export type RecordedSuffixArguments = { number: number; scope: string; port: ArmingPort; now: number; };
