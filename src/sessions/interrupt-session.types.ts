import type { Unreadable } from "../lib/unreadable.types.ts";

/** The seats herdr lists, with their status, or why herdr says nothing. */
export type Roster = { label: string; status: string; }[] | Unreadable;
/** What the interrupt takes in place of herdr: the sender, the roster and the session. */
export type InterruptDependencies = {
  run?: (arguments_: string[]) => string; agents?: () => Roster;
  /** The herdr session the seat lives in: this host's ({@link homeSeatSession}) by default. */
  session?: string;
};
/** Where the command's success and failure lines go. */
export type Streams = { out?: (line: string) => void; err?: (line: string) => void };
/** The seat an interrupt is asked for. */
export type InterruptLabel = { label: string; };

/** Sends the Escape key to the seat. */
export type EscapeSender = () => void;

/** The options a test gives the fake herdr command it runs. */
export type CommandOptions = { fails?: string; };

/** The options of the fake liaison command: the liaison's status, or `absent` to leave it off the roster, and the herdr failure, if any. */
export type LiaisonCommandOptions = CommandOptions & { status?: string; absent?: boolean; };

/** What one run of the command as its own process came to: its exit code, the herdr calls it made, and its error text. */
export type HostCommandRun = { code: number | null; calls: string[]; stderr: string; };

/** What interrupting a seat came to. */
export type InterruptOutcome = "interrupted" | "not-working" | "blocked" | "absent" | "refused" | "failed";
/** The outcome of one interrupt, with the reason when it failed or was refused. */
export type Interrupted = { outcome: InterruptOutcome; error?: string };
