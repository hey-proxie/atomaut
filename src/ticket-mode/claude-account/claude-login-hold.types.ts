/** What the pool keeps of the host's login between passes: when it was last read, when it was last probed, the read in flight, what was said once, and the signal list last written. */
export type ClaudeLoginState = { at: number | null; probedAt: number | null; pending: Promise<void> | null; said: Set<string>; signalled: string | null };

/** How a hold on the login is raised: the `host` it is on, where it was seen (`via`), and `why`, which is said once when the hold begins. */
export type Raise = Readonly<{ host: string; via: "check" | "pane"; why: string }>;

/** Starts that are due, read when called: the runs the pool would start now. */
export type DueStarts<Start> = () => Start[];
