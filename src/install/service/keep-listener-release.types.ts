/** A tool whose listener releases are pruned: its root folder, and its state folder. */
export type PrunedTool = Readonly<{ root: string; state: string }>;
