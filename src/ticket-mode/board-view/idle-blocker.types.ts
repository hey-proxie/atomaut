/** What the board does about an idle blocker: `complete` its ticket, `queue` it, or `read` the bodies of its merged pull requests first, which it does before it does either. */
export type IdleAction = "complete" | "queue" | "read";

/** A ticket In Progress with no run that holds queued runs back: what the board does about it, the tickets it blocks, how many pull requests it links, and the ones that have merged. */
export type IdleBlocker = Readonly<{ key: string; action: IdleAction; blocks: readonly string[]; pulls: number; merged: readonly string[] }>;
