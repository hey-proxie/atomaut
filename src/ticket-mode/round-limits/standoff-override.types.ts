import type { Unreadable } from "../../lib/unreadable.types.ts";

/** What the board read of the stand-off's pull request at its head: the head the read was at, whether the required checks have settled green, and the checks red there. A pull request it could not read is unreadable, with why. */
export type ChecksRead = Readonly<{ head: string; settled: boolean; red: readonly string[] }> | Unreadable;

/** What an override is judged on: the review's text (null when it was not read), and the checks at the head. */
export type OverrideFacts = Readonly<{ texts: readonly (string | null)[]; head: string; checks: ChecksRead }>;
