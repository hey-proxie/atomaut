// @ts-check

/** Whether a look may restart the reviewer. */
export type RestartableOption = { restartable: boolean };

/** How the decisions of a pull request changed since the last look. */
export type DecisionsSince = { since: "changed" | "unchanged" | "unknown"; edited: boolean };
