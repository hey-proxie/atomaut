// @ts-check
import type { CheckRecord } from "../check-record.types.ts";
import type { Merge } from "./installed.types.ts";

/** What a `read-again` may name that would settle its wait (HEY-469): the pull request at `pullRequest` merged, or a release that holds it. */
export type WaitsFor = Readonly<{ pullRequest: string; until: "merged" | "released" }>;

/** What a sweep knows of the events checks wait for: the merge of the pull request at an address, when a run log holds one, and whether a release holds a merge. */
export type EventFacts = Readonly<{ mergeOf: (url: string) => Merge | undefined; isReleased: (merge: Merge) => boolean }>;

/** A check that names the event it waits for. */
export type WaitingOnEvent = CheckRecord & Readonly<{ waitsFor: WaitsFor }>;
