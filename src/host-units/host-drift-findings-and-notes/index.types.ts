/**
 * The shapes of the findings the host checks produce, and of the values they carry: a finding, the states of an installed copy, a timer's window end, an orphan's origin and an owned identity file.
 */
import type { Repair } from "../../plugins/manifest.types.ts";

/** One problem the host check found: the unit it is about, what is wrong, and the facts a repair needs. */
export type Finding = {unit: string, problem: string, detail: string, revertsIdentity?: boolean, runnerVersions?: boolean, manualFix?: boolean, hostProgram?: boolean, seatAbsent?: boolean, removesUnit?: boolean, noProjectUnits?: boolean, unitsUnreadable?: boolean, shippedOnRef?: string, supersededScript?: string, missingProgram?: string, idleProgram?: string, installedCopy?: InstalledCopyState, repair?: Repair};

/**
 * HOW THE INSTALLED UNIT STANDS AGAINST THE REPOSITORY, carried on a `missingProgram` finding as the MEASURED FACT rather than as an assumption baked into its prose. It decides both the sentence the finding prints and whether `uncovered` says the shared remedy cannot fix it.
 */
export type InstalledCopyState = "current" | "stale" | "unshipped";

/** When a timer window ended: the cause, the number of ticks it ran, and the time it stopped. */
export type WindowEnd = { cause: string, ticks: number, at: string };

/** A file an install owns: where it goes, what it must hold, and `moved`, the line an install says beside its own when replacing the file is worth one. */
export type OwnedIdentityFile = { label: string; target: string; mode: number; expected: string | null; moved?: string; };

/** Where an orphaned unit came from: retired, never on a ref, unreadable, or unmerged at a commit. */
export type OrphanOrigin = { state: "retired" | "never" | "unreadable" } | { state: "unmerged", sha: string };
