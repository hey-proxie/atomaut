/**
 * Types of the blind judge: the two builds it is handed, what it is asked and what it answers.
 */

/** One build of the task: the caller's name for it, which the judge never sees, the folder it left and whether its held-out checks passed. */
export type Build = Readonly<{ label: string; tree: string; passed: boolean }>;

export type JudgeRequest = Readonly<{
  /** The task tree both builds started from: a repository whose `HEAD` is the task's one commit. */
  base: string;
  builds: readonly [Build, Build];
  criteria: string;
  /** Words that would tell a build's version, model or author, taken out of all the judge reads. */
  hide: readonly string[];
  /** Where the mapping of the judge's 1 and 2 to the labels is kept. */
  record: string;
}>;

/** One question to the judge, with the empty folder its process starts in. */
export type Question = Readonly<{ folder: string; prompt: string }>;

/** Asks the judge, and answers what it said. */
export type Ask = (question: Question) => Promise<string>;

export type JudgeHost = Readonly<{
  ask: Ask;
  /** The diff of a build's `tree` against its `base`. */
  diffOf: (base: string, tree: string) => string;
  /** A number from 0 up to 1, which orders the builds of the first question. */
  random: () => number;
}>;

export type Judged = Readonly<{
  /** The label of the better build, or null for a tie and for no answer. */
  winner: string | null;
  verdict: "won" | "tie" | "inconclusive";
  /** What decided: the checks of the builds, or the judge. */
  by: "checks" | "judge";
  reason: string | null;
}>;

/** A build as the judge reads it. */
export type Change = Readonly<{ label: string; diff: string }>;

/** What one question showed, in order, and the label the answer picked, null for a tie. */
export type Asked = Readonly<{ order: readonly string[]; picked: string | null }>;

/** A question as the record keeps it: one not answered yet, or never, has no pick. */
export type Kept = Asked & Readonly<{ isAnswered: boolean }>;

export type Questioning = Readonly<{ criteria: string; folder: string; ask: Ask; record: string }>;

/** What is asked once the folder of the judge's process is made. */
export type InFolder<T> = (folder: string) => Promise<T>;

/** A question a test's judge heard, with what its folder held then. */
export type Heard = Question & Readonly<{ inFolder: readonly string[] }>;

/** How the judge is asked for real: what starts it and what it may spend. */
export type ClaudeJudgeAsk = Readonly<{ model: string; effort: string; maxUsd: number; timeoutMs: number }>;

export type ClaudeHost = Readonly<{
  claude: string;
  env: Readonly<Record<string, string | undefined>>;
  /** `tickets.evalLive`, read before every question. */
  isLiveOn: () => boolean;
}>;

/** Where a diff is read: a folder of its own, the task tree and the builder's folder. */
export type Places = Readonly<{ scratch: string; base: string; tree: string }>;

/** A task tree of a test, and where its builder's copy of it goes. */
export type TaskFolders = Readonly<{ base: string; tree: string }>;

/** Answers a diff, in a test. */
export type Reading = () => string;

/** Runs git on a build's files, and answers what it printed. */
export type StagingGit = (command: readonly string[], encoding?: "utf8" | "latin1") => string;

/** A builder's files, staged: the git that reads them, and the commit they are compared with. */
export type Staged = Readonly<{ git: StagingGit; head: string; treeOfStart: () => string }>;

/** Where a folder is copied to be staged, the repository that stages it and the commit it is staged over. */
export type Copy = Readonly<{ files: string; repository: string; head: string }>;

/** What is read from a builder's staged files. */
export type Reader<Read> = (staged: Staged) => Read;

/** A change as `git apply` takes it, and the lines it adds and removes. */
export type TreePatch = Readonly<{ patch: string; changedLines: number }>;

/** A script that stands for `claude`, and the switch it is asked under. */
export type StandIn = Readonly<{ name: string; script: string; isLiveOn?: boolean }>;
