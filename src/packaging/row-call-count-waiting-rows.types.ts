/** The wait a test gives a claimed row: labels that make it wait, a body line, or the rows that block it. */
export interface ClaimedRowWait { labels?: string[]; body?: string; blockedBy?: any }

/** A label taken off a row, with the time it was taken off. */
export interface LiftedLabel { name: string; at: string }

/** Code that runs while console.error is captured. */
export type CapturedBody = () => void;

/** Puts the original console.error back. */
export type RestoreConsole = () => void;
