import type { CodeHostRows } from "../../plugins/contracts/code-host-rows.types.ts";

/** A request the code host is asked for when it reads a pull request's Tests-first facts. */
export type TestsFirstRequest = Parameters<CodeHostRows["testsFirstReadsOf"]>[0];

/** The Tests-first switch a claim is given: on, so a row must name its test, or off. */
export type TestsFirstSetting = { testsFirst: boolean };

/** Why a claim was refused: the reason the row was not claimed. */
export type ClaimRefusal = { reason: string };
