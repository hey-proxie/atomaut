import { useCallback, useEffect, useRef, useState } from "react";
import { scopeToRead } from "../../../src/ticket-mode/ticket-picking/assignee-filter.ts";
import type { Answer } from "../api/answer.types.ts";
import type { Client } from "../api/client.ts";
import type { People, Ticket, TicketsPageView, TicketView } from "../api/types.ts";
import { projectRead } from "./shell-model.ts";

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
type PageReader = (after: string | null) => Promise<Answer<TicketsPageView>>;

/** When the reads that follow the first list may be made: `listed` once it has arrived, `onDemand` is the config's `scopes`, and `projects` its `projects`. */
export type ReadsWhen = Readonly<{ listed: boolean; onDemand: boolean; projects?: boolean }>;

type FoundState = ReturnType<typeof useFoundState>;

type ProgressState = ReturnType<typeof useProgressState>;

type ReadRefs = ReturnType<typeof useReadRefs>;

type ReadParents = ReturnType<typeof useReadParents>;

type ReadCtx = Readonly<{ found: FoundState; progress: ProgressState; refs: ReadRefs; markRead: (want: string) => void; readParents: ReadParents }>;

/**
 * The reads that follow the first list. The parents, the people and the projects are read after it (the instance works the parents out from the tickets it last listed) and after the first paint, so
 * the list never waits on them. A read for a connection ends with the connection, which remounts the caller, so a page of one instance never lands on another's view.
 * @param client the client the reads are made with
 * @param options the connection's state and which reads it allows
 * @param options.listed whether the first list has arrived
 * @param options.onDemand whether the config reads scopes on demand
 * @param options.projects whether the config reads a project at a time
 */
export function useScopeReads(client: Client, { listed, onDemand, projects = false }: ReadsWhen): ScopeReads {
  const found = useFoundState();
  const progress = useProgressState();
  const refs = useReadRefs();
  useMountedTracking(refs);
  const readParents = useReadParents(client, found, refs);
  useFollowupReads({ client, listed, onDemand, projects, found, refs, readParents });
  const readOnce = useReadOnce({ found, progress, refs, readParents });
  const { readScope, readProject } = useOnDemandReads({ client, onDemand, projects, readOnce, refs });
  return { extra: found.extra, parents: found.parents, held: found.held, projectNames: found.projectNames, reading: progress.reading, read: progress.read, refusal: progress.refusal, readScope, readProject };
}

function useFoundState() {
  const [extra, setExtra] = useState<readonly TicketView[]>([]);
  const [parents, setParents] = useState<readonly Ticket[]>([]);
  const [held, setHeld] = useState<People | null>(null);
  const [projectNames, setProjectNames] = useState<readonly string[] | null>(null);
  return { extra, setExtra, parents, setParents, held, setHeld, projectNames, setProjectNames };
}

function useProgressState() {
  const [reading, setReading] = useState<string | null>(null);
  const [read, setRead] = useState<ReadonlySet<string>>(new Set());
  const [refusal, setRefusal] = useState<ScopeReads["refusal"]>(null);
  return { reading, setReading, read, setRead, refusal, setRefusal };
}

function useReadRefs() {
  const mounted = useRef(true);
  const busy = useRef<string | null>(null);
  const done = useRef<ReadonlySet<string>>(new Set());
  return { mounted, busy, done };
}

function useMountedTracking(refs: ReadRefs): void {
  const { mounted } = refs;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
}

function useReadParents(client: Client, found: FoundState, refs: ReadRefs) {
  const { mounted } = refs;
  const { setParents } = found;
  return useCallback(async () => {
    const answer = await client.parents();
    if (mounted.current && answer.ok) setParents(answer.data);
  }, [client]);
}

function useFollowupReads({ client, listed, onDemand, projects, found, refs, readParents }: Readonly<{ client: Client; listed: boolean; onDemand: boolean; projects: boolean; found: FoundState; refs: ReadRefs; readParents: ReadParents }>): void {
  useEffect(() => {
    if (!listed) return;
    void readParents();
    if (projects) readProjectNames(client, found.setProjectNames, refs.mounted);
    if (!onDemand) return;
    readPeople(client, found.setHeld, refs.mounted);
  }, [client, listed, onDemand, projects, readParents]);
}

function readProjectNames(client: Client, setProjectNames: FoundState["setProjectNames"], mounted: ReadRefs["mounted"]): void {
  void client.projects().then((answer) => {
    if (mounted.current && answer.ok) setProjectNames(answer.data.map(({ name }) => name));
  });
}

function readPeople(client: Client, setHeld: FoundState["setHeld"], mounted: ReadRefs["mounted"]): void {
  void client.people().then((answer) => {
    if (mounted.current && answer.ok) setHeld(answer.data);
  });
}

function useReadOnce({ found, progress, refs, readParents }: Readonly<{ found: FoundState; progress: ProgressState; refs: ReadRefs; readParents: ReadParents }>): (want: string, readPage: PageReader) => void {
  const markRead = useMarkRead(progress, refs);
  return useCallback((want: string, readPage: PageReader) => startRead({ found, progress, refs, markRead, readParents }, want, readPage), [markRead, readParents]);
}

function useMarkRead(progress: ProgressState, refs: ReadRefs): (want: string) => void {
  const { done } = refs;
  const { setRead } = progress;
  return useCallback((want: string) => {
    done.current = new Set([...done.current, want]);
    setRead(done.current);
  }, [done, setRead]);
}

function startRead(ctx: ReadCtx, want: string, readPage: PageReader): void {
  const { busy } = ctx.refs;
  if (busy.current === want) return;
  busy.current = want;
  ctx.progress.setReading(want);
  ctx.progress.setRefusal(null);
  void finishRead(ctx, want, readPage);
}

async function finishRead(ctx: ReadCtx, want: string, readPage: PageReader): Promise<void> {
  const { busy, mounted } = ctx.refs;
  const failure = await readPages(readPage, (tickets) => keepPageTickets(ctx.found, mounted, tickets));
  if (!mounted.current) return;
  if (failure === null) {
    await markReadAndParents(ctx, want);
  } else {
    ctx.progress.setRefusal({ scope: want, sentence: failure });
  }
  busy.current = null;
  if (mounted.current) ctx.progress.setReading(null);
}

async function markReadAndParents({ markRead, readParents }: ReadCtx, want: string): Promise<void> {
  markRead(want);
  await readParents();
}

function keepPageTickets(found: FoundState, mounted: ReadRefs["mounted"], tickets: readonly TicketView[]): boolean {
  if (mounted.current) found.setExtra((before) => [...before, ...tickets]);
  return mounted.current;
}

function useOnDemandReads({ client, onDemand, projects, readOnce, refs }: Readonly<{ client: Client; onDemand: boolean; projects: boolean; readOnce: (want: string, readPage: PageReader) => void; refs: ReadRefs }>) {
  const { done } = refs;
  const readScope = useCallback((scope: string) => {
    const want = onDemand ? scopeToRead(scope, done.current) : null;
    if (want !== null) readOnce(want, (after) => client.ticketsPage(want, after));
  }, [client, onDemand, readOnce]);
  const readProject = useCallback((name: string) => {
    if (projects && !done.current.has(projectRead(name))) readOnce(projectRead(name), (after) => client.projectPage(name, after));
  }, [client, projects, readOnce]);
  return { readScope, readProject };
}

/**
 * Reads the pages one after another, from the one `after` names, handing each to `onPage`, which answers whether to go on (it does not once the page that asked has gone). Resolves to the server's
 * sentence when a page is refused, and to null when the last one has been read or the reading was stopped.
 * @param readPage reads one page of the list, from the page `after` names
 * @param onPage takes a page's tickets and answers whether to read the next page
 * @param after the page to read from, or null for the first
 */
async function readPages(readPage: PageReader, onPage: (tickets: readonly TicketView[]) => boolean, after: string | null = null): Promise<string | null> {
  const page = await readPage(after);
  if (!page.ok) return page.refusal;
  const goesOn = onPage(page.data.tickets);
  return goesOn && typeof page.data.next === "string" ? readPages(readPage, onPage, page.data.next) : null;
}
