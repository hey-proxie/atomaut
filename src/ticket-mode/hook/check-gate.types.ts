/** What the gate found: why the call is refused, or null when it may run, and what to say about the pushes it let through unchecked. */
export type CheckGate = Readonly<{ refusal: string | null; notes: readonly string[] }>;

/** One push as judged: its refusal or null, or why it could not be judged. */
export type PushCheck = Readonly<{ refusal: string | null; unchecked?: string }>;

/** Why a push from the repository at `root` is refused, or null. */
export type RefusalIn = (root: string) => string | null;

export type Manifest = { scripts?: Record<string, unknown> } | null;

/** The git the gate asks, held so a test can put another one in its place. */
export type CheckGitHolder = { git: CheckGit };

/** What the gate asks of git. Each THROWS when git cannot answer, with what git said. */
export type CheckGit = Readonly<{
  /** The root of the repository that holds `directory`. */
  rootOf: (directory: string) => string;
  /** The tree of the commit at `HEAD` of the repository at `root`. */
  headTreeOf: (root: string) => string;
}>;
