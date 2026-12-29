/** The writing time a summary states, and how many minutes it is from the moment compared with. */
export type StatedWritingTime = { stated: string; driftMinutes: number; };

/** What the drift from an instant is measured with: the stated time, the day and month it names, and the instant it is compared with. */
export type InstantDriftInput = {
  stated: string; statedOfDay: number; day: string; monthName: string; now: Date;
};

/** An instant read on the London wall clock: its London year, and the minutes since 1970-01-01 00:00 on that clock. */
export type LondonWallClock = { year: number; minutes: number; };
