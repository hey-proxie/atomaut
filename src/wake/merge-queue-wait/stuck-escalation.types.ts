import type { CommandRunner, LineWriter } from "../index.types.ts";
import type { Board, RowPlacer } from "./filed-stuck-rows.types.ts";
import type { Asker, UnavailableReader } from "./stuck-cause-keys.types.ts";

/** Writes a cause key down as escalated, so the same cause is not labelled again. */
export type EscalationRecorder = (key: string) => void;

/** Gives the repository a keyed subject names, or `null` when the project declares none for it. */
export type RepositoryLookup = (repositoryKey: string) => string | null;

/** Gives the board a filed row is put on, or `null` when none is declared. */
export type BoardLookup = () => Board | null;

/** The memory and the seams an escalation is made with; each is optional and has its own default. */
export type EscalationMemory = {
  log?: LineWriter; escalated?: Set<string>; record?: EscalationRecorder; unavailable?: UnavailableReader;
  repoOf?: RepositoryLookup; ask?: Asker | null; boardOf?: BoardLookup;
};

/** The options of `escalateStuck`: the seam `gh` is run through, and the memory the escalations are made with. */
export type EscalationOptions = EscalationMemory & { run?: CommandRunner; };

/** The seams one stuck line is escalated through, and the memory the escalations are recorded in. */
export type EscalationSeams = {
  run: CommandRunner; log: LineWriter; escalated: Set<string>; record: EscalationRecorder;
  unavailable: UnavailableReader; repoOf: RepositoryLookup; ask: Asker | null; boardOf: BoardLookup;
};

/** Where a stuck cause's escalation lands: the ref it is said by, the primary's row when it is a label, a filed row's title, and the call that places it. */
export type EscalationTarget = { ref: string; row: number | null; title: string | null; place: RowPlacer; };

/** The pieces a cleared key's re-asks need: the key, where it lands, the asker, and the seams they are said through. */
export type ClearedReask = { key: string; target: EscalationTarget; ask: Asker | null; run: CommandRunner; log: LineWriter; };

/** The pieces one stuck line's escalation needs: its key and ref, where it lands, the asker, the seams, and the memory. */
export type StuckEscalation = {
  key: string; ref: string; target: EscalationTarget; ask: Asker | null; run: CommandRunner; log: LineWriter; record: EscalationRecorder;
};

/** The row a line was placed on, numbered or not, or `null` when the escalation was refused. */
export type PlacedRow = { row: number | null; };

/** A stuck line that names no row this project can escalate, and the seam the line is said through. */
export type UnplacedLine = { line: string; log: LineWriter; };

/** A key already escalated, whose re-asks are read through the seams it was escalated with. */
export type AlreadyEscalatedLine = { key: string; ref: string; target: EscalationTarget; seams: EscalationSeams; };

/** A key whose session is out of allowance now, and the reason it gave. */
export type OutageLine = { key: string; ref: string; outage: string; log: LineWriter; };

/** A refused escalation: the ref, what was thrown, and the seam the line is said through. */
export type CouldNotEscalate = { ref: string; err: any; log: LineWriter; };

/** The escalation that was made, and the memory it is written to. */
export type RecordedEscalation = { key: string; ref: string; record: EscalationRecorder; log: LineWriter; };
