import type { CiRun } from "../../plugins/contracts/code-host.ts";
import type { CiFacts, Settled } from "./index.types.ts";

/** An item as judged: where it stands, and what the sentence about it needs. */
export type CiJudged = Readonly<{ status: Settled; facts: CiFacts }>;

/** A run as judged, which the words are made of. */
export type CiSaid = Readonly<{ run: CiRun; status: Settled; facts?: CiFacts }>;

/** When a whole run is judged, and whether its worker has been told that a run is stuck, by {@link stuckKey}. */
export type StuckAsk = Readonly<{ now: number; told: (key: string) => boolean }>;

/** The facts of a run that is stuck: its attempt, the jobs done and those with no runner. */
export type StuckFacts = Extract<CiFacts, { what: "stuck" }>;

/** The facts of one job of a run. */
export type JobsFacts = Extract<CiFacts, { what: "job" }>;

/** The facts of one artifact of a run. */
export type ArtifactFacts = Extract<CiFacts, { what: "artifact" }>;
