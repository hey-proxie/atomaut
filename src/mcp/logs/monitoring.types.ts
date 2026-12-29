/** What a monitoring read is asked for: log lines or figures, the fields of either, and its window in milliseconds since the epoch. A field left out is not sent. */
export type MonitoringAsk = Readonly<{
  read: "logs" | "figures";
  host?: string;
  unit?: string;
  level?: string;
  match?: string;
  limit?: string;
  query?: string;
  step?: string;
  since?: number;
  until?: number;
}>;

export type StoredLogLine = Readonly<{ time: string; host: string; unit: string; level: string; text: string }>;

/** One series: its labels, and its points as `[seconds since the epoch, value]`. */
export type StoredFigures = Readonly<{ labels: Readonly<Record<string, string>>; points: readonly (readonly [number, string])[] }>;

/** The board's answer: the window, `lines` or `series` with their `step`, the rows hidden where the read may say, and each thing that was cut. */
export type MonitoringRead = Readonly<{
  since: number;
  until: number;
  lines?: readonly StoredLogLine[];
  series?: readonly StoredFigures[];
  step?: number;
  hidden?: number;
  cut: readonly string[];
}>;

/** A read as text: the head, then one line for each row. */
export type MonitoringText = Readonly<{ head: string; lines: readonly string[] }>;

/** What the command says on stderr for a failure, and the code it exits with. */
export type MonitoringFailure = Readonly<{ said: string; code: number }>;

/** What the command line asked for, and whether it wants JSON. */
export type MonitoringCommandAsk = Readonly<{ ask: MonitoringAsk; json: boolean }>;
