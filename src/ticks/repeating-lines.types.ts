/**
 * `lines` are the newest copies, raw, in the order the tick wrote them; `count` is the consecutive-tick run ending at the newest complete tick; `since` is when the run's first tick began; `atLeast` says the run reaches the edge of the window.
 */
export type RepeatingGroup = { lines: string[], count: number, since: string, atLeast: boolean };

/** What settling the groups takes: the caller's settle seam, if it gave one, the groups that repeat, and the log of a failure. */
export type SettledGroupsOptions = { settle: ((groups: RepeatingGroup[]) => RepeatingGroup[]) | undefined; groups: RepeatingGroup[]; log: (line: string) => void; };

/** One order a repeating line makes: the session that answers it, its cause and key, and the prompt it is given. */
export type RepeatingLineOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** What the repeating lines are found from: the complete ticks, how many make a repetition, and the allowlist. */
export type RepeatingLinesOptions = {
        ticks: { at: string; lines: Map<string, string>; }[]; minTicks?: number;
        allow?: { pattern: RegExp; reason: string; }[];
    };

/** What the groups of runs are found from: the newest tick's lines are grouped with the ticks, the threshold and the allowlist. */
export type GroupsOfRunsOptions = { ticks: { at: string; lines: Map<string, string>; }[]; minTicks: number; allow: { pattern: RegExp; reason: string; }[]; };

/** The raw lines of one run of ticks, and the run's length in ticks. */
export type LineGroup = { lines: string[]; count: number; };

/** What the run of one line is found from: the ticks, the line's normalised text, the threshold and the allowlist. */
export type RepeatingRunOptions = { ticks: { at: string; lines: Map<string, string>; }[]; line: string; minTicks: number; allow: { pattern: RegExp; reason: string; }[]; };

/** A run of consecutive ticks: the index of the tick it began on, and its length. */
export type RunOfTicks = { start: number; count: number; };

/** What one raw line is added to a group with: the groups by start, the run's start and length, and the raw line. */
export type AddToGroupOptions = { byStart: Map<number, LineGroup>; start: number; count: number; raw: string; };

/** A parsed allowlist entry: the pattern whose lines are never offered, and the reason they are expected. */
export type AllowEntry = { pattern: RegExp; reason: string; };

/** An allowlist entry as the file wrote it, before it is checked. */
export type AllowEntryFields = { pattern?: unknown; reason?: unknown; };

/** One complete tick of the journal: when it began, and its lines by their normalised text. */
export type JournalTick = { at: string; lines: Map<string, string>; };

/** A journal tick as it is being read: when it began, its lines, and whether its end has been seen. */
export type TickBeingRead = { at: string; lines: Map<string, string>; done: boolean; };
