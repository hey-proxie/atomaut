/** Tells the reader that the CI budget's host file could not be read, and why. */
export type SaySettingsProblem = (problem: string) => void;

/** The parts of a host file the CI budget reads: its tickets block, when it has one. */
export type HostWithTickets = { tickets?: unknown };
