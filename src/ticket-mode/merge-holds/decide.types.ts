import type { PersonHold } from "../../holds/person-hold.types.ts";
import type { AskHold } from "./ask.types.ts";

/**
 * A hold the board asked for, or is to ask for: the ticket it is for, and when. `refused` marks one that is not known to be on the code host whole, whose label may be on: it is asked for again, and lifted like any other, and `why` is what the
 * code host said when it refused. `person` is the person's hold on the pull request, and `forPerson` marks a record no round wanted, which goes once the person's hold does.
 * `byHand` (HEY-368) is a hold `disarm` placed: only `arm` ends it, or the pull request merging or closing, so no round, commit or review lifts it. It keeps the pull request from merging, not from review (HEY-468), and `arm` ends it whether or not the head is approved.
 * `onPurpose` (HEY-561) is a hold somebody asked for in words, which only the owner's release ends, or the pull request merging or closing.
 * `review` (HEY-371) is a review's reason to hold it, which `review.ts` records and ends. `ask` (HEY-404) is a parked run's, which `ask.ts` records and ends.
 */
export type Hold = Readonly<{ key: string; since: number; refused?: true; why?: string; person?: PersonHold; forPerson?: true; byHand?: HandHold; review?: ReviewHold; ask?: AskHold; onPurpose?: PurposeHold }>;

/** Why a review holds a pull request: who asked for changes at `head`, or `by` null while `head` is being reviewed again. */
export type ReviewHold = Readonly<{ head: string; by: string | null }>;

/** A hold on purpose (HEY-561): what the pull request waits for, who asked (null for the run itself), and when (ISO). */
export type PurposeHold = Readonly<{ reason: string; who: string | null; at: string }>;

/** A hold `disarm` placed: who it was named for (null when nobody was named), and when (ISO). */
export type HandHold = Readonly<{ who: string | null; at: string }>;

/** A hold a round wants placed: the pull request, its ticket's key, the record that holds it already, if any, and the time. */
export type RoundPlacement = Readonly<{ url: string; key: string; hold: Hold | undefined; now: number }>;

/** The holds, by the pull request's address. */
export type Holds = Readonly<Record<string, Hold>>;

/** What a pass changes: the holds to place, those to lift on the code host, those to drop from the record with no call, those a round now wants that were a person's alone, and those whose `ask` is to be recorded or ended. */
export type HoldChanges = Readonly<{ place: readonly { url: string; key: string }[]; lift: readonly string[]; forget: readonly string[]; claim: readonly string[]; asks: readonly string[] }>;
