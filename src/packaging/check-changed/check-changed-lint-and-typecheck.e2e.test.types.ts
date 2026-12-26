/** Whether a test plugin's rule reports the debugger statement it is given. */
export type PluginSwitch = { reports: boolean };

/** This repository's `typecheck` script cut at its `tsc`: what starts it, and the flags it gets. */
export type TypecheckScript = { launcher: string; flags: string[] };

/** The part of `package.json` the typecheck cases read: its scripts by name. */
export type PackageScripts = { scripts: Record<string, string> };
