// @ts-check
/** The types of `old-launcher.ts`: what says whether the old launcher can go. */

/** Where the old launcher is, the homes the tool has had, and the version folders the queue's runs hold (null when the queue cannot be read). */
export type OldLauncher = Readonly<{ binDir: string; toolHomes: readonly string[]; toolRootsInUse: () => readonly string[] | null }>;
