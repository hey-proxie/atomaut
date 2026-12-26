/** The lanes one tick could not read (`refused`) and the lanes its pacing skipped (`paced`). */
export type LaneSplit = { refused: string[]; paced: string[] };

/** A stood-in `process.exit`: it is called with the exit code the code under test asks for. */
export type ExitRecorder = (code: number) => void;

/** A test body that runs while stderr and `process.exit` are stood in for. */
export type StandInBody = () => void;

/** One paced skip of a lane, with the lanes it refused. */
export type PacedSkip = { refused: string[] };

/** The options of one offer line: whether the pacing skipped the open rows. */
export type OfferLineOptions = { paced: boolean };

/** A read that returns its output, or nothing, while stderr is captured. */
export type StderrRead = () => string | void;

/** A repository the sweep reads, and when its last whole read was stamped (absent when never stamped). */
export type SweepRepository = { name: string; readAtMs?: number };

/** A test body that runs with a scratch state directory, given its path. */
export type StateDirectoryBody = (stateDirectory: string) => void;
