import type { RepositoryReading, TrunkReading } from "./failure-ledger.types.ts";
import type { unresolvedOwnerEvents } from "../pulls/pr-ownership.ts";

/** An entry whose chairman label nobody added: its number and the actor who added it, or null. */
export type IgnoredChairmanEntry = { number: number; actor: string | null };

/** The inputs of recording the chairman labels nobody added: the entries, the repository, the state directory and the clock. */
export type ChairmanLabelsOptions<Entry extends IgnoredChairmanEntry> = { ignored: Entry[]; repo: string; stateDir: string; now: number };

/** An entry with whether its line is in the ledger. */
export type RecordedEntry<Entry> = Entry & { recorded: boolean };

/** An emergency label the gate ignored: its number, the actor and the reason it was not honoured. */
export type IgnoredEmergencyEntry = { number: number; actor: string | null; why: string };

/** An emergency label the gate honoured: its number and the incident it was honoured for. */
export type HonouredEmergencyEntry = { number: number; incident: string };

/** The inputs of recording the emergency labels: the ignored and honoured entries, the repository, the state directory and the clock. */
export type EmergencyPriorityOptions<Ignored extends IgnoredEmergencyEntry, Honoured extends HonouredEmergencyEntry> = { ignored: Ignored[]; honoured: Honoured[]; repo: string; stateDir: string; now: number };

/** The entries after recording: each ignored one with whether its line is in the ledger, and each honoured one with whether it is fresh and recorded. */
export type EmergencyPriorityResult<Ignored, Honoured> = { ignored: RecordedEntry<Ignored>[]; honoured: (Honoured & { fresh: boolean; recorded: boolean })[] };

/** The inputs of recording what one tick read: the readings, the pull requests, the owner lookup and the messaging audit's home. */
export type TickFailuresOptions = { trunkRed: TrunkReading; keyedTrunkReds: RepositoryReading[]; prs: any[]; stateDir: string; now: number; ownerOf: Parameters<typeof unresolvedOwnerEvents>[1]; homeRepo: string; home?: string; say?: (line: string) => void; };

/** The inputs of the messaging audit: the home it reads, the ledger's path, the state directory, the clock and where its lines go. */
export type MessagingAuditOptions = { home: string; logPath: string; stateDir: string; now: number; say: (line: string) => void };
