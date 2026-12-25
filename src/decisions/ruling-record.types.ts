import type { Reading, Ruling, RulingSettlement, World } from "./ruling-check.types.ts";

/** What the tick is given in one pass: the host's state directory, the world it read, the time, and where lines are posted and logged. */
export type RulingTickOptions = { stateDir: string; world: World; now: number; comment: (issue: number, line: string) => void; log?: (line: string) => void; };

/** One settled ruling the tick acts on, with where it is recorded and posted. */
export type TickOneRulingOptions = { stateDirectory: string; settled: RulingSettlement; now: number; comment: (issue: number, line: string) => void; log: (line: string) => void; };

/** The rulings the record holds, and whether the record could be read. */
export type RulingRecord = { status: "none" | "read" | "unreadable"; rulings: Ruling[]; };

/** The text of the record file, or why it could not be read. */
export type RecordText = { status: "none" | "unreadable" } | { status: "read"; text: string };

/** A ruling that has just failed past its grace, with its reading, to post its first line. */
export type PostFirstLineOptions = { stateDirectory: string; ruling: Ruling; reading: Reading; now: number; comment: (issue: number, line: string) => void; log: (line: string) => void; };

/** How the command runs: the state directory it records in, and the clock it reads. */
export type MainOptions = { argv?: string[]; stateDir?: string; now?: () => string; };

/** A ruling as the command line gave it. */
export type RecordRulingInput = { stateDir: string; by: string | undefined; on: number; checks: string[]; at: string; grace?: number; };

/** The outcome of recording a ruling: its id, whether it was newly recorded, or the reason it was refused. */
export type RecordRulingResult = { ok: true; id: string; fresh: boolean; } | { ok: false; why: string; };

/** The fields a ruling is refused by. */
export type RefusalInput = { by: string | undefined; on: number; checks: string[]; at: string; grace: number; };
