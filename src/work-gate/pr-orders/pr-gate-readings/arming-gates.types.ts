import type { OrgSideVerdict } from "../../../specs/acceptance-commands.types.ts";

/** The pull request fields the arming gate reads: its head, when it was read. */
export type ArmingPull = { headRefOid?: unknown; };

/** The seams of `acceptanceGateOf`: the pull request lookup and the org-side verdict. */
export type AcceptanceGateSeams = { prOf: (number: number) => ArmingPull | null | undefined; gateOf: (pr: any) => OrgSideVerdict | null; };

/** A pull request the gate would not arm, and why. */
export type WithheldPull = { number: number; why: string; };

/** The pull requests the acceptance gate lets arm, and those it withholds with their reasons. */
export type AcceptanceGateResult = { armable: number[]; withheld: WithheldPull[]; };

/** Whether one pull request may arm, and if not, why. */
export type ArmingDecision = { armable: true; } | { armable: false; why: string; };

/** The seams of the tree-wide guards: eligibility, checkout, preparation, discovery, the run and the release. */
export type TreeWideGuardSeams = {
  eligible: (pr: any) => { eligible: true; } | { eligible: false; reason: string; };
  checkout: (head: string, number: number) => string; prepare?: (cwd: string) => void; discover: (cwd: string) => string[];
  run: (files: string[], cwd: string) => { ok: boolean; lines: string[]; ran: number; timedOut: boolean; }; release?: (cwd: string) => void;
};

/** A pull request's checkout at its head, with the seams the guards run through. */
export type GuardedCheckout = { head: string; short: string; cwd: string; seams: TreeWideGuardSeams; };

/** The checkout's guard files and where they run. */
export type RanGuardInput = { head: string; short: string; files: string[]; cwd: string; run: TreeWideGuardSeams["run"]; };

/** A step's value, or the error it threw. */
export type ValueOrError<T> = { value: T; } | { error: unknown; };

/** A step that gives a value or throws. */
export type ValueStep<T> = () => T;
