/** One tick of the journal: whether it began inside a Claude pause, and whether an idle offer followed it. */
export type TickOffer = { inPause: boolean; offeredIdle: boolean };

/** The idle figures of the ticks: the ones with an idle offer, the minutes they make, the ticks that count, and the paused idle minutes. */
export type IdleStats = { ticksWithIdleOffer: number; idleMinutes: number; ticks: number; pausedIdleMinutes: number };

/** The claims taken back, by reason: the voiding ones in `byReason`, the others in `otherReleases`, each counted by reason. */
export type ReleaseStats = { voided: number; byReason: Record<string, number>; otherReleases: Record<string, number> };

/** The two counts of releases by reason that a release line is added to: the voiding ones and the other ones. */
export type ReleaseMaps = { byReason: Map<string, number>; otherReleases: Map<string, number> };

/** The stalls and `org-health` signals the ledger holds: the org and claim stalls, and the count of each health signal by name. */
export type LedgerStats = { orgStalled: number; claimStalled: number; healthBySignal: Record<string, number> };

/** What a delivery's cause key names: its cause, and for an `org-health` delivery the signal it names. */
export type CauseOfDelivery = { cause: string | undefined; signal: string; };
