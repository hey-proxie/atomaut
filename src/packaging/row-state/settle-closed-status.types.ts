/** The answer a counted `moveStatus` gives: moved, or refused with a reason. */
export type MoveAnswer = { moved: true } | { moved: false, notOnBoard: boolean, reason: string };
