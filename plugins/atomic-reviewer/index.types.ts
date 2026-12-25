/** The fallback model the host file names for the reviewer, when it names one. */
export type FallbackModelOption = { fallbackModel?: string };

/** A fake process result script for `exec`: the path `which` finds (`null` for none) and the status `codex login status` exits with. */
export type ExecScript = { path?: string | null; status?: number | null };

/** The work a log is kept for while it runs: the stderr written while it runs is kept. */
export type LogAct = () => Promise<void>;
