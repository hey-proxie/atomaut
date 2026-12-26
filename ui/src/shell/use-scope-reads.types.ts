import type { Answer } from "../api/answer.types.ts";
import type { Client } from "../api/client.ts";
import type { People, Ticket, TicketsPageView, TicketView } from "../api/types.ts";
import type { useFoundState, useProgressState, useReadParents, useReadRefs } from "./use-scope-reads.ts";

/** What the Tickets page reads beyond the first list, as `ui.html` does: the tickets of the scopes and projects chosen, who holds the rest, the projects to pick from, and the parents the tree nests under. */
export type ScopeReads = Readonly<{
  /** The tickets of the scopes and projects read on demand so far, which join the first list. */
  extra: readonly TicketView[];
  /** The parents of the listed tickets that are not listed themselves, so the tree keeps a child under its epic whatever the scope. */
  parents: readonly Ticket[];
  /** Who holds the open tickets, for the Assignee counts of an instance that reads scopes on demand; null until read, and on an instance that does not. */
  held: People | null;
  /** The names of the tracker's open projects, for an instance that reads a project at a time; null until read, and on an instance that does not. */
  projectNames: readonly string[] | null;
  /** The scope or project (`projectRead`) being read now, or null. */
  reading: string | null;
  /** The scopes and projects read so far. */
  read: ReadonlySet<string>;
  /** The scope or project that could not be read last and the server's sentence for it, or null. */
  refusal: Readonly<{ scope: string; sentence: string }> | null;
  /** Reads the tickets of `scope`, a page at a time, when this instance reads scopes on demand and does not hold them yet. */
  readScope: (scope: string) => void;
  /** Reads the open tickets of the project named `name`, a page at a time, when this instance reads a project at a time and has not read it yet. */
  readProject: (name: string) => void;
}>;

/** One page of a list read on demand, from the page `after` names or from the first. */
export type PageReader = (after: string | null) => Promise<Answer<TicketsPageView>>;

/** When the reads that follow the first list may be made: `listed` once it has arrived, `onDemand` is the config's `scopes`, and `projects` its `projects`. */
export type ReadsWhen = Readonly<{ listed: boolean; onDemand: boolean; projects?: boolean }>;

/** The state of the tickets the reads found: the extra tickets, the parents, who holds the rest and the project names, with their setters. */
export type FoundState = ReturnType<typeof useFoundState>;

/** The state of the reads' progress: the scope being read, the reads made, and the refusal, with their setters. */
export type ProgressState = ReturnType<typeof useProgressState>;

/** The refs the reads keep between renders: whether the page is mounted, the read in progress, and the reads done. */
export type ReadRefs = ReturnType<typeof useReadRefs>;

/** Reads the listed tickets' parents, and keeps them. */
export type ReadParents = ReturnType<typeof useReadParents>;

/** What a read needs of the page: the found and progress state, the refs, the way to mark a read done, and the parents read. */
export type ReadContext = Readonly<{ found: FoundState; progress: ProgressState; refs: ReadRefs; markRead: MarkRead; readParents: ReadParents }>;

/** What the reads that follow the first list are given: the client, the connection's state and which reads it allows, and the state they write to. */
export type FollowupReadsInputs = Readonly<{ client: Client; listed: boolean; onDemand: boolean; projects: boolean; found: FoundState; refs: ReadRefs; readParents: ReadParents }>;

/** Reads one list of the page, from the page given, and keeps what it finds, unless the read was refused or stopped. */
export type ReadOnce = (want: string, readPage: PageReader) => void;

/** What the read-once hook is given: the found and progress state, the refs and the parents read. */
export type ReadOnceInputs = Readonly<{ found: FoundState; progress: ProgressState; refs: ReadRefs; readParents: ReadParents }>;

/** Marks a scope or project as read. */
export type MarkRead = (want: string) => void;

/** What the on-demand reads are given: the client, whether scopes and projects are read on demand, the read once, and the refs. */
export type OnDemandReadsInputs = Readonly<{ client: Client; onDemand: boolean; projects: boolean; readOnce: ReadOnce; refs: ReadRefs }>;

/** Takes a page's tickets, and answers whether the reading of the list goes on. */
export type PageTicketsCallback = (tickets: readonly TicketView[]) => boolean;
