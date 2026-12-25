/** The facts about a pull request the sweep decides on, which a case may override: its labels and its check runs. */
export type SweepPullFacts = { labels: string[]; checkRunCount: number };
