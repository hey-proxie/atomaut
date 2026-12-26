/** The ticket of each open pull request on the board: what {@link declaredIn} reads a pull request wait by, built once for a walk. */
export type Board = Readonly<{ pullOwner: ReadonlyMap<string, string> }>;
