/** The options a git call of a test takes beyond its arguments: the directory it runs in. */
export interface GitOptions {
  cwd?: string;
}

/** A git call of a test: the directory it runs in, then its arguments. */
export type GitCall = (cwd: string, ...arguments_: string[]) => string;

/** A file a test commits: the directory, the path, its content and the commit message. */
export interface CommitSpec {
  cwd: string;
  path: string;
  content: string;
  message: string;
}

/** One stamp the carry writes: the directory it stamps and the session that owns it. */
export interface StampCall {
  directory: string;
  session: string;
}

/** A carry that landed, with the diffstat of what origin/main contributed. */
export interface CarriedDiffstat {
  diffstat: string;
}

/** A carry that was refused, with the reason it gives. */
export interface CarryRefusal {
  reason: string;
}

/** One line of the removal log, with whether its scratch tree was still on disk when the line was written. */
export interface RemovalLineWithDisk {
  event: string;
  path: string;
  caller: string;
  reason: string;
  onDisk: boolean;
}
