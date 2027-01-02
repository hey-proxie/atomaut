/**
 * Types of `sweep.ts`.
 */
import type { HeldGroup } from "../../board-filing/held/held.types.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { TriageFound, TriageRun, TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import type { HostLoad } from "../../server/serving/idle-fill.types.ts";
import type { TriageSettings } from "../../settings/index.types.ts";
import type { Note, OpenTicket, Seams } from "../triage.types.ts";
import type { ActingBoard } from "./act.types.ts";
import type { BoardCode } from "./board-code.types.ts";
import type { EvidenceAsk } from "./evidence.types.ts";
import type { Hold } from "./hold.types.ts";

/** What the sweep needs of the board. */
export type TriageSweepDependencies = Readonly<{
  settings: () => TriageSettings | undefined;
  stateDir: string;
  queue: () => Queue;
  /** Whether the board starts nothing now: an allowance, a login or the host's load. */
  held: () => boolean;
  load: () => HostLoad;
  now: () => number;
  log: (line: string) => void;
  code: () => Promise<BoardCode>;
  /** The open tickets. Throws when the tracker cannot be asked. */
  openTickets: () => Promise<readonly OpenTicket[]>;
  seams: () => Seams;
  /** How a second try's evidence is read beside the seams: the commit of a merged pull request, and a ticket. */
  evidence: Pick<EvidenceAsk, "pullCommit" | "readTicket">;
}> & Pick<ActingBoard, "post" | "queueTicket" | "room">;

export type TriageSweep = () => Promise<void>;

/** A run about to start: its settings, its start, why it is due, the groups it judges and the ids of those it tries a second time. */
export type Started = Readonly<{ settings: TriageSettings; at: number; due: string; groups: readonly HeldGroup[]; retrying: ReadonlySet<string> }>;

/** What a sweep has done or said once already. */
export type Said = "interrupted" | "no-goal";

export type ResultAsk = Readonly<{ settings: TriageSettings; notes: readonly Note[]; groups: readonly HeldGroup[]; retrying: ReadonlySet<string>; hold: Hold }>;

export type FailedRun = Readonly<{ reason: string; wasHit: boolean }>;

/** A recorded run about to be judged and acted on. */
export type Acted = Readonly<{ run: TriageRun; started: Started; hold: Hold }>;

export type EndedRun = Readonly<{ found: TriageFound; wasHit: boolean }>;

export type Judged = Readonly<{ found: TriageFound; verdicts: readonly TriageVerdict[] }>;
