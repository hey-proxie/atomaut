export type Idle = Readonly<{
  /** What the worker's transcript holds, or null for a session whose transcript was never written. */
  transcript: readonly string[] | null;
  /** What the pane shows. */
  screen: string;
  /** What the note names it waits on (an undeclared wait), or nothing. */
  waitingOn?: string;
}>;
