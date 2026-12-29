/** One of the three ways a file is run. */
export type Mode = "normal" | "late" | "slow";

/** What one run said of one file. A part it did not write is absent. */
export interface Reading {
  passed?: boolean | undefined;
  programs?: number | undefined;
}

/** A run that wrote both parts, so it can be judged. */
export type JudgedReading = Readonly<{ passed: boolean; programs: number }>;

/** One file and the runs of it that finished. `late` is also absent for a file that opts out of the late end. */
export interface FileReadings {
  file: string;
  normal: Reading;
  late?: Reading | undefined;
  slow?: Reading | undefined;
}

/** What is said of one file: `red` fails the check, `skipped` is left to the `suite` job. */
export interface Finding {
  level: "red" | "skipped";
  text: string;
}
