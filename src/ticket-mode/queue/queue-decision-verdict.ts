// @ts-check
/**
 * module: the note a reviewer's `needs a decision` verdict leaves on its run (HEY-82)
 *
 * THE STALE-BLOCK NOTE'S RULES (A11-213), FOR A DECISION A PERSON OWES: the note is the run's `handedBack`, which reads Needs you.
 */
import { isStaleBlockNote } from "../board-view/stale-block.ts";
import { isDecisionVerdictNote } from "../decisions/decision-verdict.ts";
import { type Queue } from "./queue-entries-and-outcomes.ts";
import { recordHandedBackNote } from "./queue-pull-heads.ts";

/** A note a look at run `key`'s pull requests puts on it, or null to clear the one of its kind, written at `now`. */
export type Noted = Readonly<{ key: string; note: string | null; now?: number }>;

/**
 * The board's note on the finished run `key`, whose pull request's reviewer asks for a decision (`decisionNoteOf`): the `note` becomes its `handedBack` in `queue`, as of `now`, and a null note clears a `handedBack` this wrote. It takes the place of a
 * stale-block note, which says only that the block stands, and of no other `handedBack`. PURE.
 */
export const recordDecisionVerdict = (queue: Queue, { key, note, now }: Noted): Queue =>
  recordHandedBackNote(queue, key, { note, isOwn: note === null ? isDecisionVerdictNote : (text) => isDecisionVerdictNote(text) || isStaleBlockNote(text), now });
