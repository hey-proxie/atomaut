import type { ExecFileSyncOptionsWithStringEncoding } from "node:child_process";

import type { Finding, HostReads } from "./host/hang-settings.types.ts";
import type { RebootOutcome } from "./host-kernel/deferral-streak.types.ts";
import type { KernelReading } from "./host-kernel/kernel-release-reading.types.ts";
import type { RebootRecord, RecordStore } from "./host-kernel/reboot-record.types.ts";
import type { DrainDependencies, RebootHost, StillStopped } from "./install/update/reboot-drain.types.ts";

/** Reads the release the kernel runs. */
export type ReleaseReader = () => string;

/** Lists the names in `/boot`. */
export type BootEntryLister = () => string[];

/** Opens the record of the last reboot. */
export type RecordStoreSource = () => RecordStore;

/** A clock, in ms. */
export type Clock = () => number;

/** The seams and options of `kernelFindings`, each optional. */
export interface KernelFindingsOptions {
  uname?: ReleaseReader;
  bootEntries?: BootEntryLister;
  store?: RecordStoreSource;
  now?: Clock;
  bootedAt?: Clock;
  reads?: HostReads;
  crashSettings?: boolean;
}

/** The seams and options of `kernelNotes`, each optional. */
export interface KernelNotesOptions {
  uname?: ReleaseReader;
  bootEntries?: BootEntryLister;
}

/** A read that failed, and why. */
export interface UnreadRead {
  unread: string;
}

/** The record of the last reboot, or why it could not be read. */
export type LastRecordRead = UnreadRead | { record: RebootRecord | null };

/** The text of a file, or why it could not be read. */
export type TextRead = UnreadRead | { text: string };

/** When this boot happened, in ms, or why it could not be read. */
export type BootTimeRead = UnreadRead | { at: number };

/** The host a reboot runs on, or why it could not be read. */
export type HostFactsRead = UnreadRead | { host: RebootHost };

/** A crash record this user cannot read, and the path that refused it. */
export interface UnreadCrashRecord {
  at: string;
  cause: unknown;
}

/** Lists the crash records under a folder, down to a depth. */
export type PstoreWalk = (directory: string, depth: number) => string[];

/** The arguments of `walkDeeper`: one folder of the pstore archive and the walk that goes below it. */
export interface WalkDeeperArguments {
  directory: string;
  name: string;
  depth: number;
  walk: PstoreWalk;
}

/** Takes the trace of a failed reboot. */
export type TraceWriter = (text: string) => void;

/** The line `--reboot` says, and the exit status it ends with. */
export interface RebootLine {
  line: string;
  exitCode: 0 | 1;
}

/** Starts a program: `execFileSync` in production. */
export type CommandSpawner = (file: string, arguments_: string[], options: ExecFileSyncOptionsWithStringEncoding) => string;

/** Runs a command and returns its output. */
export type CommandRunner = (argv: string[]) => string;

/** Everything a reboot reads and does, each one a seam the tests replace. */
export type RebootDependencies = DrainDependencies & { uname: ReleaseReader, bootEntries: BootEntryLister, store: RecordStore, host: () => RebootHost, row?: number };

/** What a reboot ends with: its outcome, and the reading, finding or error that explains it. */
export type RebootResult = StillStopped & { outcome: RebootOutcome, reading?: KernelReading, finding?: Finding, held?: string[], error?: string };

/** A reboot ready to stop what starts work: the host, the kernel reading and the record to restore. */
export type PendingReboot = Readonly<{ host: RebootHost; reading: KernelReading; previous: RebootRecord | null }>;
