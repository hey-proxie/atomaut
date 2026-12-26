import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** For a refusal of the `## After-merge checks` section: the After-merge lines the planner was briefed with, and the lines its plan moves there. */
export type AfterMergeRefusal = Readonly<{ lines: readonly string[]; moved: readonly string[] }>;

/** One ticket's refusal: its key, the board's words and, for a refusal of the `## After-merge checks` section, what the planner needs to fix it. */
export type FormatRefusal = Readonly<{ key: string; refusal: string; afterMerge?: AfterMergeRefusal }>;

/** What {@link SENT_BACK_FILE} holds: how many rounds the board handled, how many of them refused an `## After-merge checks` section, and what each refusal was. */
export type SentBack = Readonly<{ count: number; afterMerge: number; refusals: readonly string[] }>;

/**
 * What one refusal round is about: the run, where its files are, the round's number among all of the run's (`roundNumber`) and the number it is shown with (`shown`: among the After-merge checks rounds, for one that
 * refuses that section), the file written for it, the count file as it was, and whether it is that section's last round, which asks for the conversion to `agent` checks (`convert`).
 */
export type Round = Readonly<{ entry: Entry; place: RunPlace; roundNumber: number; shown: number; file: string; refusals: readonly FormatRefusal[]; before: SentBack; convert: boolean }>;

/** The options of a planning run the send-back tests start: whether its tickets plan as one batch, whether prompts go over the async herdr, the ticket's description and whether its planners are spent. */
export type PlanningOptions = { batch?: boolean; asyncPrompts?: boolean; description?: string; spent?: boolean };

/** Lets one prompt held by the test herdr go on: the resolve of the prompt it waits on. */
export type ReleaseWaiter = () => void;

/** What the send-back tests read from the count file of a run: how many rounds, how many After-merge rounds, and each refusal. */
export type SentBackFile = { count: number; afterMerge: number; refusals: string[] };
