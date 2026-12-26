/** The directories and stubs one test builds: a live state directory, a candidate checkout, a tool checkout, a record, and the timers it has stopped. */
export type Rig = { root: string; live: string; copy: string; record: string; candidate: string; tool: string; stopped: string[] };

/** A test body that runs with a rig. */
export type RigBody = (fixture: Rig) => void;

/** The overrides one windowed run takes: the boot id it reads, and the timer it disables. */
export type RunOverrides = { bootId?: string | null; disableTimer?: (unit: string) => void };

/** A row of the record as these tests read it: a gap, a stop or a refusal has a kind, a tick has none. */
export type RecordRow = { kind?: string };

/** A record row read by its tick time and its kind. */
export type TimedRecordRow = { tickMs?: number; kind?: string };

/** A record row read by its kind and its cause. */
export type KindAndCauseRow = { kind: string; cause: string };

/** What the rig's candidate child is handed. */
export type CandidateArguments = { rows: string[] };
