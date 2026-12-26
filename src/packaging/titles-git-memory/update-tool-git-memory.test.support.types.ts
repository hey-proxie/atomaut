/** The tool's checkout as plain data: every release, what is fetched, where HEAD is and what is modified. */
export type ToolRepository = {
  /** every release the origin has, and the tracked files of each */
  releases: Record<string, string[]>;
  /** the tags the checkout already holds */
  fetched: string[];
  /** the tag HEAD is detached at */
  head: string;
  /** the porcelain lines of tracked files that are modified */
  modified?: string[];
};

/** The stand-in git of the tool's checkout: it answers one command's arguments with what git would print, or throws. */
export type ToolGit = (arguments_: string[]) => string;

/** One command's answer over the repository, or `undefined` when the command is not its own. */
export type ToolAnswer = (repository: ToolRepository, arguments_: string[]) => string | undefined;
