/** A program's run: it takes the program and its argument list, and returns what it printed. */
export type ProgramRun = (command: string, commandArguments: string[]) => string;

/** The directory a command runs in. */
export type CommandWhere = { cwd: string; };

/** A command run in a directory: it takes the program, its argument list and where it runs, and returns what it printed. */
export type ProgramExec = (command: string, commandArguments: string[], where: CommandWhere) => string;

/** An issue as a claim reads it: its number, title, labels and state. */
export type IssueClaim = { number: number, title: string, labels: string[], state?: "OPEN" | "CLOSED" };

/** What a claim or a dispatch answers: a claim whose board Status could not follow says why, and a refusal names its reason. */
export type ClaimOutcome =
  | { claimed: true; statusMoved: true; }
  | { claimed: true; statusMoved: false; notOnBoard: boolean; statusReason: string; }
  | { claimed: false; reason: string; };

/**
 * The tracker a row lives in: its key (empty for the primary project's first tracker), its repository, and its board when it has one.
 * `board` is optional: a tracker with no board has a card nobody may move, and `moveProjectStatus` says so rather than moving the first tracker's card.
 */
export type Tracker = { key: string, repo: string, board?: { owner: string, number: number } };
