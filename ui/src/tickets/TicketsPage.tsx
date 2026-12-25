import { useState } from "react";
import { ReconnectingNote } from "../lifecycle/ReconnectingNote.tsx";
import { NewTicket } from "../new-ticket/NewTicket.tsx";
import { ScopeChips } from "../shell/ScopeChips.tsx";
import { useShell } from "../shell/ShellProvider.tsx";
import type { ShellValue } from "../shell/ShellProvider.types.ts";
import { FromSearchBanner, HeldBanner, PausedBanner, StatusBanner } from "./Banners.tsx";
import { useFromSearch } from "../search/use-from-search.ts";
import { EmptyPanelView } from "./EmptyPanelView.tsx";
import { FailureBanner } from "./FailureBanner.tsx";
import { FilterRow } from "./FilterRow.tsx";
import { SearchResults } from "./SearchResults.tsx";
import { QueueBar } from "./QueueBar.tsx";
import { Sections, type SectionsContext } from "./Sections.tsx";
import { mergedTickets } from "../shell/shell-model.ts";
import { TicketsHeader } from "./TicketsHeader.tsx";
import { TicketsUnreachable } from "./TicketsUnreachable.tsx";
import { TicketsSkeleton } from "./TicketsSkeleton.tsx";
import { countText, planPatternOf, queueOptionsOf, type QueueOptions } from "./tickets-model.ts";
import { useFolding } from "./use-folding.ts";
import { useQueueNow } from "./use-queue-now.ts";
import { useBatch, useSelection, type BatchState, type Selection } from "./use-queue-state.ts";
import { useSuggestion } from "./use-suggestion.ts";
import { useReadiness } from "./use-readiness.ts";
import { ImproveDialog, type Improving } from "./ImproveDialog.tsx";
import { isParentTicket } from "../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import { useTicketActions } from "./use-ticket-actions.ts";
import { useFilters, useList } from "./use-tickets-page.ts";
import { useWorkspaceSearch, type WorkspaceSearch } from "./use-workspace-search.ts";
import type { RowContext } from "./TicketRow.tsx";

const NO_OPTIONS: QueueOptions = { planOffered: false, batch: { model: "", effort: "", plan: false }, custom: false, customLabel: "" };

type Page = ReturnType<typeof usePage>;

/** Why Grill and Improve with the writer cannot start on a machine with no ticket writer, in `ui.html`'s words. */
const NO_WRITER = "this machine names no tickets.writer, so it writes no tickets: name one in the host file";

/**
 * Why "Improve with the writer" cannot open on this machine, or null when it can: it opens the New ticket dialog, which needs a ticket writer.
 * @param shell the shell's read values
 */
const improveReasonOf = (shell: ShellValue): string | null => (shell.config?.writer === true ? null : NO_WRITER);

/** The Tickets page: the list of what is open, its filters, and the queue bar. */
export function TicketsPage() {
  return useShell().connectionsReady ? <TicketsContent /> : <Pending />;
}

/** Until the connections are read the page is its header over the board's skeleton, which needs nothing the browser remembers. */
function Pending() {
  return (
    <>
      <TicketsHeader count={null} allOpen={false} foldable={false} onFold={() => undefined} writer />
      <TicketsSkeleton />
    </>
  );
}

/**
 * The page once the connections are read: the header, the unreachable frame (or the failure banner), and the body. New ticket needs an instance that writes tickets and answers: it opens nothing before the config is read, and nothing while the connection is paused.
 * It sits outside the unreachable frame, which swaps its element when the connection drops or returns: a request held in what it wraps would be lost with it.
 */
function TicketsContent() {
  const shell = useShell();
  const page = usePage(shell);
  const [newTicketOpen, setNewTicketOpen] = useState(false);
  const openNewTicket = shell.config?.writer === true && shell.unreachable === null ? () => setNewTicketOpen(true) : undefined;
  return (
    <>
      <PageChrome shell={shell} page={page} newTicketOpen={newTicketOpen} setNewTicketOpen={setNewTicketOpen} openNewTicket={openNewTicket} />
      <PageBody shell={shell} page={page} openNewTicket={openNewTicket} />
    </>
  );
}

function PageChrome({ shell, page, newTicketOpen, setNewTicketOpen, openNewTicket }: Readonly<{ shell: ShellValue; page: Page; newTicketOpen: boolean; setNewTicketOpen: (open: boolean) => void; openNewTicket?: () => void }>) {
  const writing = shell.config?.writer === true;
  return (
    <>
      {headerOf({ shell, page, openNewTicket })}
      <ScopeChips />
      {writing && shell.config !== null ? <NewTicket config={shell.config} paused={pausedNameOf(shell.unreachable, shell.connection)} open={newTicketOpen} onClose={() => setNewTicketOpen(false)} /> : null}
      {improveDialogOf({ writing, config: shell.config, page })}
    </>
  );
}

function headerOf({ shell, page, openNewTicket }: Readonly<{ shell: ShellValue; page: Page; openNewTicket?: () => void }>) {
  const { tickets, connection, config, unreachable } = shell;
  const loaded = tickets.state !== "loading" && page.list.source !== null;
  return (
    <TicketsHeader
      count={headerCountOf({ loaded, shell, page })}
      allOpen={page.folding.allOpen} foldable={page.list.sections.length > 0} onFold={page.folding.foldAll} writer={config?.writer !== false}
      {...(openNewTicket === undefined ? {} : { onNewTicket: openNewTicket })}
      pausedFor={pausedNameOf(unreachable, connection)} lastKnown={unreachable !== null && tickets.data !== null}
    />
  );
}

function PageBody({ shell, page, openNewTicket }: Readonly<{ shell: ShellValue; page: Page; openNewTicket?: () => void }>) {
  return (
    <TicketsUnreachable>
      <FailureBanner refusal={page.actions.refusal} clearRefusal={page.actions.clearRefusal} />
      <Body page={page} shell={shell} {...(openNewTicket === undefined ? {} : { onNewTicket: openNewTicket })} />
    </TicketsUnreachable>
  );
}

/**
 * The connection a paused banner or dialog names: the connection's name while it is unreachable, else null.
 * @param unreachable the shell's unreachable sentence, or null
 * @param connection the shell's connection, or null
 * @returns the name, or null
 */
function pausedNameOf(unreachable: ShellValue["unreachable"], connection: ShellValue["connection"]): string | null {
  return unreachable === null ? null : (connection?.name ?? "");
}

/**
 * The header's count: the project's ticket count once the tickets read has landed and the list has a source, else null.
 * @param seams what the count is worked out from
 * @param seams.loaded whether the tickets read has landed and the list has a source
 * @param seams.shell the shell's read values
 * @param seams.page the page's held state
 * @returns the count, or null
 */
function headerCountOf(seams: { loaded: boolean; shell: ShellValue; page: Page }): string | null {
  return seams.loaded && seams.page.list.source !== null ? countText(seams.shell.projectTickets.length, seams.page.list.source) : null;
}

/**
 * The Improve dialog while it is open and the machine can write tickets, else null.
 * @param seams what the dialog is opened from
 * @param seams.writing whether the machine writes tickets
 * @param seams.config the shell's config, once it has been read
 * @param seams.page the page's held state
 * @returns the dialog, or null
 */
function improveDialogOf(seams: { writing: boolean; config: ShellValue["config"]; page: Page }) {
  return seams.writing && seams.config !== null && seams.page.improving !== null ? <ImproveDialog improving={seams.page.improving} config={seams.config} onClose={() => seams.page.setImproving(null)} /> : null;
}

/**
 * Everything the page holds besides what the shell read: the filters, the folding, the selection, the batch's options and the actions.
 * A match the search found outside the list can be picked and queued as a listed ticket can.
 * A ticket opened from the "Search tickets" palette arrives ticked, with the banner that says so.
 * Each listed ticket's readiness score is asked only while tickets.readiness is on; a parent is not scored, since it is never queued itself.
 * @param shell the shell's read values
 */
function usePage(shell: ShellValue) {
  const filters = useFilters(shell.goal);
  const list = useList(filters);
  const search = useWorkspaceSearch(shell.client, shell.config?.search === true ? filters.filters.search : null);
  const folding = useFolding(list);
  const selection = useSelection();
  const batch = useBatch();
  const { options, suggestion, actions, queue, fromSearch, readiness } = usePageActions({ shell, search, selection, batch });
  const [improving, setImproving] = useState<Improving | null>(null);
  return { filters, list, search, folding, selection, batch, options, suggestion, actions, queue, fromSearch, readiness, improving, setImproving };
}

function usePageActions({ shell, search, selection, batch }: Readonly<{ shell: ShellValue; search: WorkspaceSearch; selection: Selection; batch: BatchState }>) {
  const selected = mergedTickets(shell.allTickets, search.results).filter(({ key }) => selection.selected.has(key));
  const options = shell.config === null ? NO_OPTIONS : queueOptionsOf(shell.config, selected, batch);
  const suggestion = useSuggestion(shell.client, [...selection.selected]);
  const { queue, learn } = useQueueNow();
  const actions = useTicketActions({ selection, batch, options, learn });
  const fromSearch = useFromSearch(shell, selection, batch);
  const scored = shell.config?.readiness === true ? shell.projectTickets.filter((ticket) => !isParentTicket(ticket)).map(({ key }) => key) : [];
  const readiness = useReadiness(shell.client, scored);
  return { options, suggestion, actions, queue, fromSearch, readiness };
}

/**
 * The page under its header: the Reconnecting line while the instance restarts, the filters, the paused banner, the notice of the last Queue its children, and the list.
 * @param props the page's held state, what the shell read and the new ticket opener
 * @param props.page the page's held state
 * @param props.shell the shell's read values
 * @param props.onNewTicket opens the New ticket dialog, when it can be opened
 */
function Body({ page, shell, onNewTicket }: Readonly<{ page: Page; shell: ShellValue; onNewTicket?: () => void }>) {
  const reconnecting = shell.queue.state === "reconnecting" || shell.tickets.state === "reconnecting";
  const restarting = reconnecting ? <ReconnectingNote refusal={shell.queue.refusal ?? shell.tickets.refusal} /> : null;
  if (shell.tickets.data === null && shell.tickets.state !== "loading") return reconnecting ? <>{restarting}<TicketsSkeleton /></> : null;
  return (
    <>
      {restarting}
      <ListTop page={page} shell={shell} />
      <ListByState page={page} shell={shell} {...(onNewTicket === undefined ? {} : { onNewTicket })} />
    </>
  );
}

function ListTop({ page, shell }: Readonly<{ page: Page; shell: ShellValue }>) {
  return (
    <>
      <FilterRow filters={page.filters} list={page.list} />
      {page.fromSearch.banner === null ? null : <FromSearchBanner view={page.fromSearch.banner} />}
      {page.fromSearch.unreadable === null ? null : <StatusBanner>The ticket opened from search could not be read: {page.fromSearch.unreadable}. Open it from search again.</StatusBanner>}
      <HeldBanner held={shell.queue.data?.held} />
      {shell.queue.data?.paused === true ? <PausedBanner /> : null}
      {page.actions.notice === null ? null : <StatusBanner>{page.actions.notice}</StatusBanner>}
    </>
  );
}

/**
 * The list by the tickets read's state: its skeleton, its empty panel, or its sections. The queue says which tickets are already on it, so nothing is offered to be picked until it has been read.
 * @param props the page's held state, what the shell read and the new ticket opener
 * @param props.page the page's held state
 * @param props.shell the shell's read values
 * @param props.onNewTicket opens the New ticket dialog, when it can be opened
 */
function ListByState({ page, shell, onNewTicket }: Readonly<{ page: Page; shell: ShellValue; onNewTicket?: () => void }>) {
  const { state } = shell.tickets;
  const stillLoading = state === "loading" || (shell.queue.data === null && shell.queue.state === "loading");
  if (stillLoading) return <TicketsSkeleton />;
  if (state === "empty") return <EmptyPanelView list={page.list} writer={shell.config?.writer !== false} {...(onNewTicket === undefined ? {} : { onNewTicket })} />;
  return shell.tickets.data === null ? null : <Listing page={page} shell={shell} />;
}

/**
 * The sections, the search's matches outside them, and the queue bar while tickets are selected.
 * @param props the page's held state and the shell's read values
 * @param props.page the page's held state
 * @param props.shell the shell's read values
 */
function Listing({ page, shell }: Readonly<{ page: Page; shell: ShellValue }>) {
  const { list } = page;
  const context = contextOf(page, shell);
  return (
    <>
      <Sections sections={list.sections} context={context} />
      <SearchResults search={page.search} listed={shell.projectTickets} context={context} />
      <SelectionBar page={page} shell={shell} />
    </>
  );
}

function SelectionBar({ page, shell }: Readonly<{ page: Page; shell: ShellValue }>) {
  const { selection, actions, batch, options, suggestion } = page;
  const held = shell.tickets.cached || shell.queue.cached;
  if (selection.selected.size === 0 || shell.config === null) return null;
  return <QueueBar config={shell.config} count={selection.selected.size} options={options} batch={batch} busy={actions.busy || held} paused={shell.unreachable !== null} suggestion={suggestion} onClear={() => { selection.clear(); batch.reset(); }} onQueue={actions.queueSelected} />;
}

/**
 * What every row needs of the page: the listed ones and the search's matches outside the list alike. While the tickets or the queue drawn are the tab's kept copy, Queue, Queue children and Grill wait for the instance's own answer.
 * @param page the page's held state
 * @param shell the shell's read values
 */
function contextOf(page: Page, shell: ShellValue): SectionsContext {
  return {
    open: page.folding.open, toggleSection: page.folding.toggleSection, queue: page.queue,
    row: rowOf(page, shell),
  };
}

function rowOf(page: Page, shell: ShellValue): RowContext {
  const { list, folding, selection, actions } = page;
  const held = shell.tickets.cached || shell.queue.cached;
  return {
    queue: page.queue, selected: selection.selected, openParents: folding.openParents, showsOwner: list.showsOwner, grillReason: grillReasonOf(shell),
    plan: planPatternOf(shell.config), planUniverse: [...shell.allTickets, ...shell.contextParents],
    readiness: page.readiness, improveReason: improveReasonOf(shell), improve: (ticket, view) => page.setImproving({ ticket, view }),
    pick: selection.pick, unpick: selection.unpick, toggleParent: folding.toggleParent, queueChildren: actions.queueChildren, grill: actions.grill, paused: shell.unreachable !== null, held,
  };
}

/**
 * Why Grill cannot start on this machine, in `ui.html`'s words, or null when it can.
 * @param shell the shell's read values
 */
function grillReasonOf(shell: ShellValue): string | null {
  if (shell.config?.writer !== true) return NO_WRITER;
  return shell.config.writerGrill ? null : "Grill needs a terminal: name tickets.terminal in the host file";
}
