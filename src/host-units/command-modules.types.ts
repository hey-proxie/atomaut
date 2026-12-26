/** The command a module belongs to, and the script that starts it, as a path from the tool's root. */
export type ModuleOwner = { command: string; script: string };

/** Says whether something holds for a path. */
export type PathTest = (path: string) => boolean;
