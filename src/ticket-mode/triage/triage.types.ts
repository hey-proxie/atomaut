/**
 * Types of a triage run (HEY-675): the held notes it judges, what the sessions answer, what the board checks of it, and what the run is handed to reach the outside.
 */
import type { PullMerge } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { Severity } from "../board-filing/drain-order.types.ts";

/** One finding of a note: a worker's title and text, the run that found it, and the repository it is about. Every word of it is data. */
export type NoteMember = Readonly<{ title: string; description: string; from: string | null; repository: string | null }>;

/** One held group, the unit triage judges: its findings, its severity when one is marked, the escalation item it names, and whether it names no rule and was seen once. */
export type Note = Readonly<{
  id: string; severity?: Severity; escalation?: string; isSeenOnce?: boolean; members: readonly NoteMember[];
  /** What the judge said would settle the note, fetched by the board for its second try. It is data, as the note is. */
  evidence?: string;
}>;

/** A note an earlier run judged and put in no group, which this run's grouping may still take. */
export type Earlier = Readonly<{ note: Note; verdict: Checked }>;

/** What a note can be judged. */
export type VerdictKind = "fixed" | "duplicate" | "out-of-date" | "file" | "small" | "unsure";

/** How much a note matters to the stated goal. */
export type Importance = "urgent" | "high" | "medium" | "low";

/** What shows that a note no longer holds: a merged pull request (`owner/name#number`), or a line of code. */
export type PullProof = Readonly<{ pull: string }>;

/** A line of one repository's code, with the text the judge read on it. */
export type LineProof = Readonly<{ repository: string; path: string; line: number; text: string }>;

export type Proof = PullProof | LineProof;

/** What the judge says of one note. */
export type Judgement = Readonly<{
  id: string; verdict: VerdictKind; impact: string; importance: Importance; escalation?: string; proof?: Proof; replacedBy?: string; duplicateOf?: string; settledBy?: string;
}>;

/** What the second reader says of a verdict that would close a note. */
export type SecondLook = Readonly<{ answer: "agrees" | "disagrees" | "not-run"; reason: string }>;

/** A judgement the board has checked: `refused` says why the judge's verdict was not accepted, and the verdict is then `unsure`. */
export type Checked = Judgement & Readonly<{ claimed?: VerdictKind; refused?: string; secondLook?: SecondLook; mergedAt?: string }>;

/** One repository of the board: its `owner/name`, its clone and the commit the run reads. */
export type Repository = Readonly<{ slug: string; clone: string; commit: string }>;

export type MergedPull = Readonly<{ repository: string; number: number; title: string; mergedAt: string }>;

export type OpenTicket = Readonly<{ key: string; title: string }>;

/** What one headless session answered: its text, what it cost, and why it gave no answer. */
export type SessionReply = Readonly<{
  text: string; usd: number; error?: string;
  /** Set when the session printed no cost, which is then not taken as none. */
  isCostUnknown?: boolean;
  /** The files a read of which the session was refused. */
  denied?: readonly string[];
}>;

/** What the probe of a judging session found: whether it is kept in its folder, and what asking cost. */
export type ProbeReply = SessionReply & Readonly<{ isConfined: boolean }>;

export type ReaderReply = Readonly<{ text: string; tokens: number | null }>;

/** Everything a run reaches outside itself by, so that a test hands it fakes. */
export type Seams = Readonly<{
  /** Lays the batches' `notes-N.json` files and the code out in a new folder, and answers it with how to remove it. */
  layOut: (ask: LayOutAsk) => Promise<LaidOut>;
  /** Asks a judging session started in `folder` to read outside it. */
  probe: (folder: string, maxUsd: number) => Promise<ProbeReply>;
  judge: (prompt: string, folder: string, maxUsd: number) => Promise<SessionReply>;
  group: (prompt: string, maxUsd: number) => Promise<SessionReply>;
  secondRead: (prompt: string, folder: string) => Promise<ReaderReply>;
  readPullMerge: (url: string) => Promise<PullMerge | null>;
  /** The text of `path` at the commit of `repository`, or null when it has no such file. */
  fileAt: (repository: Repository, path: string) => Promise<string | null>;
}>;

export type LayOutAsk = Readonly<{ batches: readonly (readonly Note[])[]; repositories: readonly Repository[]; merged: readonly MergedPull[]; openTickets: readonly OpenTicket[] }>;

export type LaidOut = Readonly<{ folder: string; remove: () => Promise<void> }>;

/** What a run is asked. `mergedBefore` is the time the code was read at, when that is not now: a later merge is no proof. */
export type TriageAsk = Readonly<{
  notes: readonly Note[]; goal: string; repositories: readonly Repository[]; merged: readonly MergedPull[]; openTickets: readonly OpenTicket[]; maxUsd: number; mergedBefore?: string;
  earlier?: readonly Earlier[];
}>;

/** One ticket the run would file. */
export type Group = Readonly<{ title: string; cause: string; repository: string; ids: readonly string[]; servesGoal: boolean }>;

export type RefusedGroup = Readonly<{ group: Group; why: string }>;

export type Grouping = Readonly<{ groups: readonly Group[]; refused: readonly RefusedGroup[] }>;

/** What a run found. Nothing of it has been acted on. */
export type TriageResult = Grouping & Readonly<{
  verdicts: readonly Checked[];
  /** The ids of the notes no session answered for, which stay waiting. */
  unjudged: readonly string[];
  /** The ids of the notes the run would close. */
  closing: readonly string[];
  failures: readonly string[];
  usd: number;
  readerTokens: number | null;
}>;
