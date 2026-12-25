import type { ReviewerHelpers } from "../../src/plugins/manifest.types.ts";

/** The settings of the fake gate: the reason it does not load, or null when it loads. */
export type GateRefusalOption = { refusal?: string | null };

/** The reviewer helpers a test gets, with the listing of reviewers they keep. */
export type HelpersOver = { reviewing: ReviewerHelpers; listed: Map<string, string> };

/** The order a reviewer is spawned by: the session it runs in. */
export type SpawnOrder = { session: string };

/** A range of a diff: its base and its head. */
export type DiffRange = { base: string; head: string };
