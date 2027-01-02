/** The whole diff, as a later review read it, or what changed since the first review, as the hook now says. */
export type Arm = "full" | "scoped";

/** One planted fault, and what a reviewer must say of it. */
export type Fault = { ticket: string; kind: "caller" | "changed-line"; path: string; old: string; new: string; expect: { file: string; caller: string | null; wrong: string } };

/** One session to make: a case, an arm and which run of it. */
export type Job = { fault: Fault; arm: Arm; nth: number };

/** What the runner was asked. */
export type Options = { cases: string; plugin: string; out: string; only: string[]; arms: Arm[]; runs: number; jobs: number };

/** A case ready for its session: its folder, its tree, and the run folder of the arm that has the hook. */
export type Prepared = { root: string; tree: string; ticketFolder: string | null };

/** What `claude -p --output-format json` answers, as far as the trial reads it. */
export type SessionAnswer = {
  result: string;
  num_turns: number;
  modelUsage: Record<string, { inputTokens: number; outputTokens: number; cacheReadInputTokens: number; cacheCreationInputTokens: number }>;
};

/** Runs git in one folder. */
export type Git = (...commandArguments: string[]) => string;

/** A case's `builder.json`, as far as the trial reads it. */
export type BuilderFile = { preWorkCommit: string };
