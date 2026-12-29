/** A check run of the incident the tests of HEY-583 replay. */
export type RunSpec = Readonly<{ name: "gate" | "browser-tests"; ids: readonly [run: number, job: number]; time: string; conclusion: "FAILURE" | "CANCELLED" | null; status?: string }>;

/** When a check run that has not concluded started, and its status. */
export type StartedAt = Readonly<{ time: string; status: string }>;
