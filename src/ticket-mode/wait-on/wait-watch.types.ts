import type { WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import type { WaitSeams } from "./wait-read.types.ts";

import type { Reading, Wait } from "./index.types.ts";
import type { Judged } from "./wait-verdict.types.ts";

/** What the board last read of one run's declared wait, for the note written at `noteAt`. `judged` is the last COMPLETED reading, and `startedAt` when the last read began (a read still under way is `running`). `unreadable` counts each item's reads in a row that said nothing, and `said` holds the items the board has already said so of. */
export type WaitPoll = { noteAt: number; readings: ReadonlyMap<string, Reading>; judged: Judged | null; startedAt: number | null; running: boolean; unreadable: Map<string, number>; said: Set<string> };

/** Called once for an item that has been unreadable {@link UNREADABLE_SAID_AFTER} reads in a row, with the item and why. */
export type SaidUnreadable = (wait: Wait, why: string) => void;

/** The polls the board holds, by the run's herdr name: in memory, so a restart reads afresh and the note's own `woke` says whether the worker was already told. */
export type WaitPolls = Map<string, WaitPoll>;

/** The poll a read is starting on, with the wait it reads and the time it starts at: marked as running from now. */
export type StartedPoll = Readonly<{ poll: WaitPoll; waits: readonly Wait[]; now: number }>;

/** Lets a test's pending read go on. */
export type ReleaseAction = () => void;

/** Says whether the fake fleet is broken for the next read. */
export type BrokenWhen = () => boolean;

/** What one poll of a wait's note is given: the note, the clock, the seams and the line sink. */
export type PollOptions = { note: WorkingNote; clock: () => number; seams: WaitSeams; say?: SaidUnreadable };

/** What the check that a poll is due is given: the polls, the name, the note and the clock. */
export type DuePollOptions = { polls: WaitPolls; name: string; note: WorkingNote; clock: () => number };

/** One read of a run's declared wait, and the judging of it. */
export type ReadAndJudge = () => Promise<void>;

/** A step that does something and gives nothing back. */
export type WatchAction = () => void;
