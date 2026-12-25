/** The connection a board read went to: its kind, such as `ssh` or a local or https one. */
export type ReadConnection = Readonly<{ kind: string }>;
