/**
 * The seams `primaryToUpdate` reads through: `git` runs git in a directory and throws as `execFileSync` does, `readHost` answers a host file's
 * parsed JSON or `null` when it cannot be read, and `homeCheckout` answers the host's primary project (`project-config.ts`'s `HOME_CHECKOUT`).
 */
export type PrimaryToUpdateSeams = {
  argv: readonly string[];
  env: Record<string, string | undefined>;
  cwd: string;
  git: (arguments_: string[], cwd: string) => string;
  readHost: (path: string) => unknown;
  homeCheckout?: () => Promise<string>;
};

/** The failure `execFileSync` throws when git exits with a status, which is what `git rev-parse` throws outside a repository (status 128). */
export type GitFailure = { status?: number };
