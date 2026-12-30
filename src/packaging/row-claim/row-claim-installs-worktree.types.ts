import type { claimWithWorktree } from "../../row-claim/claim-writes/worktree-claim.ts";

/** The `exec` a claim's worktree install and probe run through, which stands in for `pnpm` and `node`. */
export type Exec = NonNullable<Parameters<typeof claimWithWorktree>[2]["exec"]>;

/** What a claim in this suite is given: the exec that runs the install, and whether the claim is made, ordered and stamped. */
export type ClaimInScenario = { exec: Exec; claimed?: boolean; order?: string[]; stamp?: (worktree: string, session: string) => void };

/** The options of a repository this suite clones: whether it commits `pnpm-lock.yaml`. */
export type RepositoryOptions = { lockfile?: boolean };

/** One command the suite's recording exec ran: its program, its arguments, and the directory it ran in. */
export type RecordedCommand = { cmd: string; args: string[]; cwd: string };

/** The options of the recording exec: the error the install raises, and whether the install leaves its binary. */
/** What the fake install's recorder is told: the failure to raise, whether the install leaves its binary, and the step list. */
export type RecorderOptions = { fail?: Error; bin?: boolean; order?: string[] };

/** The outcome of a claim with an install step: the install's word for the tree, when there was an install. */
export type InstallOutcome = { install?: string };
