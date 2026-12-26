/** One line of a transcript and the moment it is written. */
export type Line = { at: number; text: string };

/** One generated timetable of a transcript's writes, the store's cold start and the ingest's stops. */
export type Schedule = {
  seed: number;
  lines: Line[];
  /** The #704 shape: the session finished at this moment and only its bookkeeping was rewritten after it. */
  finishedAt: number | null;
  /** The #709 shape: the state file and the store are lost just before the ingest at this tick, and the rebuild ends with an old Codex rollout. */
  coldAt: number | null;
  /** The start of each burst after the first, with the silence before it. */
  restarts: { at: number; silence: number }[];
  end: number;
};

/** The state of the writer while a schedule is built: its seed, its random draws, the lines written so far, and the last time. */
export type Writing = { seed: number; int: (lo: number, hi: number) => number; lines: Line[]; id: number; last: number };
