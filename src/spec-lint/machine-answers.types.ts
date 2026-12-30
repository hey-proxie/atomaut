/** The three facts the lint asks the machine. `null` is "could not tell" in each, and is never read as `false`. */
export type LintDependencies = {
  /** `path` may carry a Region-style `repo:` prefix. */
  fileExists: (path: string) => boolean | null;
  onPath: (executable: string) => boolean | null;
  /** Does `command` PARSE as shell, without running it. */
  shellParses: (command: string) => boolean | null;
};
