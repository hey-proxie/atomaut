/** What the fixture reports: its own pid, the run's, which leads the run's process group, and the run's child's, with what the run does. */
export type Report = { worker: number; run: number; child: number; mode: string };

/** One process as `ps` shows it. */
export type ProcessRow = { pid: number; group: number; state: string };
