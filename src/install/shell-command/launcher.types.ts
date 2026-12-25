// @ts-check
/** The types of `launcher.ts`: the paths the `atomaut` launcher script names. */

/** The agent-org home folder the shim points at, and the path of the current tool version the shim runs. */
export type LauncherPaths = Readonly<{ agentOrgHome: string; current: string }>;
