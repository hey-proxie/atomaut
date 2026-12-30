/** The programs the readings ask, git and the code host's, and the words a failed call is reported in. */
import { execFileSync } from "node:child_process";

import { rows } from "../../../plugins/rows.ts";
import { sandboxGitEnvironment } from "../../git-environment.ts";
import type { GitCall } from "../tool-version.types.ts";
import type { MessageCarrier } from "../tool-version-agreement.types.ts";

const GIT_TIMEOUT_MS = 30_000;

/** A merge_group run's log is read whole: measured 2026-10-06, 5.0 MB (49,410 lines) for the host repository, where `execFileSync`'s default 1 MiB ended the read in `ENOBUFS` and the reading in UNREAD. Read once per run, then memoised. */
const GH_MAX_BUFFER = 64 * 1024 * 1024;

export const why = (error: unknown): string => String((error as MessageCarrier | undefined)?.message ?? error).split("\n", 1)[0];

/**
 * git for a reader whose failure is an ANSWER (a commit with no lockfile, a ref this clone does not hold): stderr is captured with the failure and not left on the terminal, which a
 * `host:check` run and a tick's journal would otherwise carry as a line that is not a fault.
 * @param cwd the checkout the program runs in
 */
export const quietGit = (cwd: string): GitCall => (arguments_) => execFileSync("git", arguments_, { cwd, env: sandboxGitEnvironment(), encoding: "utf8", timeout: GIT_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });

/**
 * The code host's program run with `env` laid over this process's environment, with a 30 s cut and a 64 MiB buffer, its output as text and its stderr kept to the failure (`echo: false`: the spawn this replaces named its
 * stdio, so nothing `gh` printed reached the terminal, where a `host:check` run and a tick's journal would carry it as a line that is not a fault). The process is the code host's (A11-160, step 9); the cut, the buffer and the environment are this
 * module's. A reviewer's role environment (A11-149) runs through it, so a call writes as that role. The runner is asked for when the call is made, so a module that imports this starts nothing.
 * @param environment the variables laid over this process's environment
 */
export const ghWith = (environment: Readonly<Record<string, string>> = {}) => (arguments_: string[]): string =>
  rows().runnerWith({ env: environment, timeoutMs: GIT_TIMEOUT_MS, maxBuffer: GH_MAX_BUFFER, echo: false })(arguments_);

/** The code host's program with no environment of its own, as `ghWith` runs it with none. */
export const defaultGh = ghWith();
