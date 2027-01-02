import type { AsyncGh, Gh } from "../index.types.ts";

/** The repository (`owner/name`) and number of a pull request, as the hold addresses it. */
export type ChangeAddress = { repository: string; number: number };

/** What {@link isLabelChangeConfirmed} is asked besides the address: the change, the check of the labels it leaves and the runner. */
export type HoldChange = { change: (repository: string, number: number) => void; asked: (labels: readonly string[]) => boolean; gh: Gh };

/** What {@link isLabelChangeConfirmedAsync} is asked besides the address: the change, the check of the labels it leaves and the async runner. */
export type AsyncHoldChange = { change: (repository: string, number: number) => Promise<void>; asked: (labels: readonly string[]) => boolean; gh: AsyncGh };

/** What a test's stub `gh` starts from and how GitHub answers the hold: the refusal, the starting state and whether a change leaves it where it was. */
export type HoldStubOptions = { refuse?: (arguments_: string[]) => string | null; armed?: boolean; queued?: boolean; stays?: boolean };

/** A change to the reason label of one pull request: the pull request, and the labels to take off and the one to put on. */
export type ReasonChange = Readonly<{ repository: string; number: number; put?: string; takeOff: readonly string[] }>;

/** A reason label to put on one pull request. */
export type ReasonPut = Readonly<{ repository: string; number: number; label: string }>;
