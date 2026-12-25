/** Work that is awaited: a read or a pass of the pool's starts, a test case, or the act whose board lines are captured. */
export type AwaitedWork = () => Promise<void>;

/** Puts the real stderr writer back, once the lines of the work are captured. */
export type StderrRestore = () => void;

/** The workspace an agent of a run opened, and the pane in it that Claude runs in. */
export type OpenedPane = { workspace: string; pane: string };
