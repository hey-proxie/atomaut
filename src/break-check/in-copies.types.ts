/** The shapes only `in-copies.ts` makes. */
import type { CopyWatch } from "./copy-watch.ts";
import type { Helpers, Looked, Run } from "./index.types.ts";

/** Where the jobs' copies are, with what they are looked at with where they can be, and what ends their runs. */
export type Copying = Readonly<{ directory: string; copies: string[]; looked: Looked | undefined; signal: AbortSignal }>;

/** What runs a trial's jobs and, where the copies can be looked at, what starts further ones. */
export type Jobs = Readonly<{ run: Run; watch?: CopyWatch; helpers?: Helpers; settle?: () => Promise<void> }>;

/** One look at the copies. */
export type LookNow = () => void;
