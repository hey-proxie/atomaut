/** The git runner of a carry: it answers one git call, given its command and arguments. */
export type GitRunner = (command: string, commandArguments: string[]) => string;

/** The overrides a test makes to a carry. */
export interface CarryOverrides {
  /** The git runner, which answers each call. */
  run?: GitRunner;
}
