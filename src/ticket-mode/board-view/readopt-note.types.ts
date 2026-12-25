/** What the line needs of a run: how it was taken back or lost, and where it is now. */
export type ReadoptView = Readonly<{
  phase: string;
  readopted?: Readonly<{ at: number; from: "starting" }> | Readonly<{ at: number; from: "crashed"; reason: string }>;
  lostInRestart?: Readonly<{ at: number }>;
}>;
