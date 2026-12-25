/** Where the comparison runs, and whether it writes the baselines: `process.platform` and `UPDATE_CAPTURES`, given so a check can name them. */
export type Mode = Readonly<{ platform: NodeJS.Platform; update: boolean }>;

/** What a comparison did: matched the baseline, wrote it, or was skipped off Linux with the note it printed. */
export type Outcome = Readonly<{ kind: "matched"; share: number }> | Readonly<{ kind: "written" }> | Readonly<{ kind: "skipped"; note: string }>;

/** The options of `compareWithBaseline`: where the comparison runs, whether it writes the baseline, and the folder the baselines are in. */
export type BaselineOptions = { mode?: Mode; directory?: string };
