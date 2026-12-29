import type { CheckHead } from "./view-types-and-filters.ts";

/** A test or step that failed in a run (`test`), the check it failed in and the run's address: what the flake log records if the rerun of the run passes (A11-300). */
export type FlakeCandidate = Readonly<{ test: string; check: string; run: string }>;

/** A check that ran too long at one attempt: how long it had run when the board saw it, its longest healthy run, how long no step of it had finished and in which one (times in milliseconds; `usualMs` is what a record written before HEY-548 has instead), and the address of its job. `afterHold` says `ranMs` counts from when the board took its hold off the pull request, not from the check's start (HEY-585). */
export type OverlongCheck = Readonly<{ name: string; ranMs: number; detailsUrl: string; longestMs?: number; quietMs?: number; step?: string; usualMs?: number; afterHold?: true }>;

/**
 * The checks that ran too long at a head (HEY-278). `stopping` is from the moment the board decided to stop their runs until those runs have ended and it acted on that; `reran` is after. `checks` are the ones of the newest overrun and `first` those of the one before the rerun.
 * `final` says the head has had its one rerun, so a worker is asked and nothing is rerun. `refused` counts the cancels the code host refused, `stoppedAt` is when it took one (epoch milliseconds), and `hold` is the record of the checks held as red elsewhere that the overrun came on, which is taken up again after it.
 */
export type Overrun = Readonly<{ stage: "stopping" | "reran"; checks: readonly OverlongCheck[]; first?: readonly OverlongCheck[]; final?: true; refused?: number; stoppedAt?: number; hold?: CheckHead }>;

/**
 * What a `rerun` record of the code's own red checks holds (A11-300), as against an infrastructure failure's, which has none: why the board reran them (`for`: the checks were red at a head no one had rerun at, or the worker's reply to a round said the failure
 * is not its change's), when (`at`, epoch milliseconds), what failed (`candidates`), `passed` once the rerun came out green and the flake log has them,
 * and `overrun` when a check ran too long at the head, which any later record of the head carries: it has had its one rerun.
 */
export type RerunRecord = Readonly<{ for: "code" | "reply"; at: number; candidates: readonly FlakeCandidate[]; passed?: true; overrun?: Overrun }>;
