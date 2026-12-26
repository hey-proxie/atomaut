/** A command runner: takes the arguments of one `herdr` or `gh` call, and returns what it printed. */
export type CommandRunner = (commandArguments: string[]) => string;

/** A seat as the tick reads it: its session label and its live status. */
export type LiveAgent = { label: string; status: string; };

/** A seat known only by its session label. */
export type SeatLabel = { label: string; };

/** The outcome of a routing step that refused, with the reason it refused. */
export type RefusalOutcome = { refusal: string; };

/** A reading taken of one seat by its label: a reason, or the text read, or `null` when there is none. */
export type LabelReading = (label: string) => string | null;

/** The turns and the compactions a seat has taken, or `null` for each one that cannot be read. */
export type TurnCounts = { turns: number | null; compactions: number | null; };

/** Reads the turn counts of the seat with a label, or `null` when they cannot be read. */
export type SeatCountsReader = (label: string) => TurnCounts | null;

/** Reads a transcript file, whole or from its head. */
export type TranscriptReader = { readText: (file: string) => string; readHead: (file: string) => string; };

/** Writes one line of output: the line's text, without the line break it ends with. */
export type LineWriter = (line: string) => void;

/** A run's profile: the kind of worker, the model it runs and the effort it is given. */
export type RunProfile = { kind: string; model: string; effort: string; };

/** A seat known only by its status. */
export type SeatStatus = { status: string; };
