/** `git` in a checkout, answered with what it printed. */
import { execFile } from "node:child_process";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";

const MOST_OUTPUT = 512 * 1024 * 1024;

export const gitIn = (cwd: string, commandArguments: readonly string[]): Promise<string> => new Promise((done, failed) => {
  execFile("git", ["-c", "core.quotePath=false", ...commandArguments], { cwd, env: sandboxGitEnvironment(), maxBuffer: MOST_OUTPUT }, (error, stdout, stderr) => {
    if (error === null) done(stdout);
    else failed(new Error(stderr.trim().split("\n", 1)[0] || error.message));
  });
});

/** The paths of a `-z` `listing`. */
export const pathsOf = (listing: string): string[] => listing.split("\0").filter(Boolean);
