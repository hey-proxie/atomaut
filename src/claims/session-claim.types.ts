/** What `sessionClaim` reads and writes, each a seam a test replaces. */
export type ClaimDependencies = Readonly<{
  env: Readonly<Record<string, string | undefined>>;
  tree: string;
  git: (commandArguments: string[]) => string;
  code: readonly { key: string; repo: string }[];
  owner: (tree: string) => string | null;
  stamp: (tree: string, session: string) => void;
}>;

/** The claim's outcome: the line to print, and whether the tree is now the interactive session's. */
export type ClaimResult = Readonly<{ ok: boolean; message: string }>;
