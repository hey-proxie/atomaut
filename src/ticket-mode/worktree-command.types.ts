import type { TicketSettings } from "./settings/index.types.ts";
import type { Git } from "./worktree-ready/index.types.ts";
import type { Prepared } from "./worktree-ready/worktree.types.ts";

/** What {@link main} reaches the machine through: the host's settings, how a worktree's dependencies are installed, and git. */
export type Seams = Readonly<{ settings?: () => TicketSettings; install?: (worktree: string) => Promise<string | null>; git?: Git }>;

/** The result of the command: the exit code and the line the worker reads. */
export type CommandResult = { code: number; out: string };

/** What a worker's worktree run needs: the host's seams, the repository, the ticket's key and branch, and the options. */
export type WorktreeRun = Required<Seams> & { repository: string; key: string; own: string; options: TicketOptions };

/** What the record of a tree's stacked base is written from: the record's path, the repository, the branch it is built on, the worktree and git. */
export type StackRecordInputs = Readonly<{ path: string; repository: string; from: string; made: Prepared; git: Git }>;

/** The options of the command: the branch to make the worktree from, and the plan step that is stacked on it. */
export type TicketOptions = Readonly<{ from?: string; step?: number }>;

/** What {@link makeWorktree} is given: the host's settings, the ticket's key and the branch the worktree works on, the branch it is made from when given, and the git it is made with. */
export type MakeWorktreeOptions = { settings: TicketSettings; key: string; branch: string; from?: string; git?: Git };
