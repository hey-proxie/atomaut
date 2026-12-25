/** Writes one line to a log: the trace's own reports and refusals go through one of these. */
export type LogLine = (line: string) => void;
