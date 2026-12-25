import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { MINE } from "../tickets/tickets-model.ts";
import { ANYONE, UNASSIGNED, YOU } from "../../../src/ticket-mode/ticket-picking/assignee-filter.ts";
import type { QueueView } from "../api/types.ts";
import { useModalFocus } from "../lifecycle/use-modal-focus.ts";
import { runHref, ticketsHref, type Page } from "../shell/routes.ts";
import { useShell, type ShellValue } from "../shell/ShellProvider.tsx";
import { browserStorage } from "../shell/storage.ts";
import { SEARCH_MIN_CHARS, useWorkspaceSearch } from "../tickets/use-workspace-search.ts";
import { SearchIcon } from "./SearchIcon.tsx";
import { HANDOFF_EVENT, HANDOFF_TTL_MS, handOver, recentOf, rememberOpened } from "./search-memory.ts";
import { countText, matchesOf, metaOf, noMatchText, partsOf, SEARCH_HINT, statusOf, withRun, type Match } from "./search-model.ts";

/** How many skeleton rows the palette draws while it searches, and how wide each one's title is, as the board draws them. */
const SKELETON_WIDTHS = ["sk-search-70", "sk-search-55", "sk-search-82", "sk-search-60"] as const;

/** What every row needs of the palette: the words to highlight, the queue its status is read from, and what hovering, Open ticket and View run do. */
type RowContext = Readonly<{ query: string; queue: QueueView | null; onActive: (index: number) => void; onOpen: (match: Match) => void; onRun: (match: Match) => void }>;

type Results = ReturnType<typeof useResults>;
type Openers = ReturnType<typeof useOpeners>;
type View = ReturnType<typeof viewOf>;
type TrapKey = ReturnType<typeof useModalFocus>["onKeyDown"];

/** Everything the palette's parts read: the shell, the focus trap, the typed words, the results and the openers. */
type PaletteState = Readonly<{
  shell: ShellValue; dialog: RefObject<HTMLDivElement | null>; trapKey: TrapKey; input: RefObject<HTMLInputElement | null>;
  text: string; setText: (text: string) => void; chosen: number; setChosen: (index: number) => void; results: Results; openers: Openers; onClose: () => void;
}>;

/**
 * The "Search tickets" palette (A11-387): a modal over every page that searches every open ticket in the tracker, whoever holds it and whatever its project, and the runs in the queue.
 * ↑ and ↓ move the active row, Enter opens its ticket on the Tickets page (or views its run when its ticket is not open), Shift+Enter views its run, and Esc closes.
 * The palette's keys are its own: an Esc that closes it closes nothing behind it.
 * @param props the palette's props
 * @param props.page the page the palette is open over
 * @param props.onClose closes the palette
 */
export function SearchPalette({ page, onClose }: Readonly<{ page: Page; onClose: () => void }>) {
  const shell = useShell();
  const { dialog, onKeyDown: trapKey } = useModalFocus(onClose);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState(0);
  const results = useResults(shell, text);
  const openers = useOpeners(shell, page, onClose);
  return <PaletteView state={{ shell, dialog, trapKey, input, text, setText, chosen, setChosen, results, openers, onClose }} />;
}

/**
 * The overlay around the palette's dialog.
 * @param props the palette's state
 * @param props.state everything the palette's parts read
 */
function PaletteView({ state }: Readonly<{ state: PaletteState }>) {
  const view = viewOf(state);
  return (
    <div className="search-overlay">
      <PaletteDialog state={state} view={view} />
    </div>
  );
}

/**
 * What the palette derives from its state for its rows, its keys and its count. PURE.
 * @param state everything the palette's parts read
 */
function viewOf(state: PaletteState) {
  const { results, shell, chosen } = state;
  const active = Math.min(chosen, Math.max(results.rows.length - 1, 0));
  const searching = results.asking && results.search.searching;
  const context: RowContext = { query: results.recent ? "" : results.query, queue: shell.queue.data, onActive: state.setChosen, onOpen: state.openers.openTicket, onRun: state.openers.rememberRun };
  const count = countText({ query: results.query, searching, refused: results.search.refusal !== null, count: results.rows.length, minChars: SEARCH_MIN_CHARS });
  return { active, searching, context, count, onKey: keyHandlerOf(state, active), onKeyDown: containerKeyDown(state.trapKey) };
}

/**
 * The keys typed in the search box: ↑ and ↓ move the active row, and Enter opens it or views its run.
 * @param state everything the palette's parts read
 * @param active the index of the active row
 */
function keyHandlerOf(state: PaletteState, active: number) {
  const { rows } = state.results;
  return (event: KeyboardEvent<HTMLInputElement>) => {
    const match = rows[active];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") moveChoice(event, { active, count: rows.length, setChosen: state.setChosen });
    else if (event.key === "Enter" && match !== undefined) enterOn(event, match, state.openers);
  };
}

/**
 * Moves the active row by one with an arrow key, within the rows there are.
 * @param event the key press
 * @param move the active row, the number of rows, and how the active row is set
 * @param move.active the index of the active row
 * @param move.count the number of rows
 * @param move.setChosen sets the active row's index
 */
function moveChoice(event: KeyboardEvent<HTMLInputElement>, move: { active: number; count: number; setChosen: (index: number) => void }): void {
  event.preventDefault();
  move.setChosen(event.key === "ArrowDown" ? Math.min(move.active + 1, move.count - 1) : Math.max(move.active - 1, 0));
}

/**
 * Enter on a row: opens its ticket, or views its run when it has no ticket open, or with Shift.
 * @param event the key press
 * @param match the active row
 * @param openers what opening a row does
 */
function enterOn(event: KeyboardEvent<HTMLInputElement>, match: Match, openers: Openers): void {
  event.preventDefault();
  if (event.shiftKey || match.ticket === null) openers.viewRun(match);
  else openers.openTicket(match);
}

/**
 * The palette's dialog keys: an Esc that closes it closes nothing behind it.
 * @param trapKey the focus trap's key handler
 */
function containerKeyDown(trapKey: TrapKey) {
  return (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    trapKey(event);
  };
}

/**
 * The palette's dialog: the search box, the scope line, the results and the key hints.
 * @param props the palette's props
 * @param props.state everything the palette's parts read
 * @param props.view what the palette derives from its state
 */
function PaletteDialog({ state, view }: Readonly<{ state: PaletteState; view: View }>) {
  return (
    <div ref={state.dialog} role="dialog" aria-modal="true" aria-label="Search tickets" tabIndex={-1} className="search-palette" onKeyDown={view.onKeyDown}>
      <SearchBox state={state} view={view} />
      <SearchScope count={view.count} />
      <SearchBody state={state} view={view} />
      <KeyHints />
    </div>
  );
}

/**
 * The search box: the icon, the input and the Close button.
 * @param props the palette's props
 * @param props.state everything the palette's parts read
 * @param props.view what the palette derives from its state
 */
function SearchBox({ state, view }: Readonly<{ state: PaletteState; view: View }>) {
  return (
    <div className="search-box">
      <SearchIcon />
      <SearchInput state={state} view={view} />
      <CloseButton onClose={state.onClose} />
    </div>
  );
}

/**
 * The palette's input: the typed words, and the keys its rows answer to.
 * @param props the input's props
 * @param props.state everything the palette's parts read
 * @param props.view what the palette derives from its state
 */
function SearchInput({ state, view }: Readonly<{ state: PaletteState; view: View }>) {
  return (
    <input
      ref={state.input} type="text" role="combobox" aria-expanded="true" aria-autocomplete="list" aria-label="Search tickets" aria-controls="search-results" autoComplete="off" className="search-input"
      placeholder="Search every ticket by key, title, project, goal or person" value={state.text} {...(state.results.rows.length === 0 ? {} : { "aria-activedescendant": `search-option-${view.active}` })}
      onChange={(event) => { state.setText(event.target.value); state.setChosen(0); }} onKeyDown={view.onKey}
    />
  );
}

/**
 * The Close button, which shows the Esc key and the word Close.
 * @param props the button's props
 * @param props.onClose closes the palette
 */
function CloseButton({ onClose }: Readonly<{ onClose: () => void }>) {
  return <button type="button" className="search-close" aria-label="Close search" onClick={onClose}><span className="search-close-key">Esc</span><span className="search-close-word">Close</span></button>;
}

/**
 * The line that says what is searched, and how many rows there are.
 * @param props the scope line's props
 * @param props.count the count's text
 */
function SearchScope({ count }: Readonly<{ count: ReturnType<typeof countText> }>) {
  return (
    <div className="search-scope">
      <span>Searching every project and everyone's tickets</span>
      <span className="search-spacer" />
      <span role="status">{count}</span>
    </div>
  );
}

/**
 * The results area: the refusals, the Recently opened notes, the rows and the notes for an empty result.
 * @param props the palette's props
 * @param props.state everything the palette's parts read
 * @param props.view what the palette derives from its state
 */
function SearchBody({ state, view }: Readonly<{ state: PaletteState; view: View }>) {
  return (
    <div className="search-body">
      <Refusals state={state} />
      <RecentNotes results={state.results} />
      <SearchList state={state} view={view} />
      {state.results.recent && state.results.rows.length === 0 ? <Note title={null} /> : null}
      {state.results.nothingFound ? <Note title={noMatchText(state.results.query)} /> : null}
    </div>
  );
}

/**
 * The refusals of opening a ticket, and of a search the tracker could not finish (with Retry).
 * @param props the palette's props
 * @param props.state everything the palette's parts read
 */
function Refusals({ state }: Readonly<{ state: PaletteState }>) {
  return (
    <>
      {state.openers.refusal === null ? null : <Refusal title="Not opened." sentence={state.openers.refusal} />}
      {state.results.asking && state.results.search.refusal !== null ? <Refusal title="Search did not finish." sentence={state.results.search.refusal} onRetry={state.results.retry} /> : null}
    </>
  );
}

/**
 * The notes about Recently opened: that it cannot be read, and its heading over the rows it lists.
 * @param props the palette's props
 * @param props.results the search's results
 */
function RecentNotes({ results }: Readonly<{ results: Results }>) {
  return (
    <>
      {results.recentUnreadable === null ? null : <div role="status" className="search-recent-unreadable">Recently opened could not be read: {results.recentUnreadable}.</div>}
      {results.recent && results.rows.length > 0 ? <div className="search-heading">Recently opened</div> : null}
    </>
  );
}

/**
 * The listbox of the matching rows, or the skeleton rows while the search runs.
 * @param props the palette's props
 * @param props.state everything the palette's parts read
 * @param props.view what the palette derives from its state
 */
function SearchList({ state, view }: Readonly<{ state: PaletteState; view: View }>) {
  return (
    <ul id="search-results" role="listbox" aria-label="Matching tickets" aria-busy={view.searching} className="search-list">
      {view.searching ? <SkeletonRows /> : state.results.rows.map((match, index) => (
        <ResultRow key={match.key} match={match} index={index} active={index === view.active} context={view.context} />
      ))}
    </ul>
  );
}

/**
 * What opening a row does: the ticket is handed to the Tickets page, ticked, and a run's page is loaded. Both are remembered in Recently opened.
 * The reason the last Open ticket could not hand its ticket over is shown in the palette, which stays open.
 * Recently opened is a convenience: a browser that refuses to keep it still opens the ticket, and the palette says it cannot read the list the next time it opens.
 * On Tickets already, the page takes it where it is; from any other page, Tickets is loaded and takes it then.
 * @param shell the shell's value, with the project and scope the ticket is handed over from
 * @param page the page the palette is open over
 * @param onClose closes the palette
 */
function useOpeners(shell: ShellValue, page: Page, onClose: () => void) {
  const storage = browserStorage();
  const [refusal, setRefusal] = useState<string | null>(null);
  const dependencies: OpenDependencies = { storage, shell, page, onClose, refuse: (message: string) => setRefusal(message) };
  return { openTicket: (match: Match) => openTicketOf(dependencies, match), viewRun: (match: Match) => viewRunOf(storage, match), rememberRun: (match: Match) => rememberOpened(storage, match), refusal };
}

type OpenDependencies = { storage: ReturnType<typeof browserStorage>; shell: ShellValue; page: Page; onClose: () => void; refuse: (message: string) => void };

/**
 * Hands a row's ticket over to the Tickets page and closes the palette, or says why it could not.
 * @param deps what opening needs: the storage, the shell, the page, closing, and how a refusal is shown
 * @param match the row opened
 */
function openTicketOf(deps: OpenDependencies, match: Match): void {
  if (match.ticket === null) return;
  const refused = handOver(deps.storage, {
    key: match.key, project: match.ticket.project, assignee: match.ticket.assignee ?? null, fromProject: deps.shell.project, fromScope: deps.shell.scope, fromScopeName: scopeNameOf(deps.shell), expires: Date.now() + HANDOFF_TTL_MS,
  });
  if (refused !== null) return deps.refuse(`The ticket could not be handed to the Tickets page: ${refused}.`);
  rememberOpened(deps.storage, match);
  deps.onClose();
  goToTickets(deps.page);
}

/**
 * Takes the Tickets page to the ticket that was handed over: ticked on it already, or loaded to take it.
 * @param page the page the palette is open over
 */
function goToTickets(page: Page): void {
  if (page === "tickets") globalThis.dispatchEvent(new Event(HANDOFF_EVENT));
  else globalThis.location.assign(ticketsHref);
}

/**
 * Loads a row's run page, and remembers the row in Recently opened.
 * @param storage the browser's storage
 * @param match the row whose run is viewed
 */
function viewRunOf(storage: ReturnType<typeof browserStorage>, match: Match): void {
  if (match.run === null) return;
  rememberOpened(storage, match);
  globalThis.location.assign(runHref(match.key));
}

/**
 * The scope the person is in, as the Tickets page names it: Mine, Anyone, Unassigned, or the person's name.
 * @param shell the shell's value, with the scope the person is in
 */
function scopeNameOf(shell: ShellValue): string {
  if (shell.scope === YOU) return MINE;
  if (shell.scope === ANYONE) return "Anyone";
  if (shell.scope === UNASSIGNED) return "Unassigned";
  return shell.allTickets.find((ticket) => ticket.assignee?.id === shell.scope)?.assignee?.name ?? "that person's tickets";
}

/**
 * What the palette asks the tracker and shows for the words typed: the matches, or Recently opened while fewer than `SEARCH_MIN_CHARS` are typed.
 * Retry gives the search a client of its own, which asks again for the same words.
 * @param shell the shell's value, with the client that asks the tracker
 * @param text the words typed in the palette
 */
function useResults(shell: ShellValue, text: string) {
  const [attempt, setAttempt] = useState(0);
  const client = useMemo(() => ({ ...shell.client, attempt }), [shell.client, attempt]);
  const search = useWorkspaceSearch(client, text);
  const [kept] = useState(() => recentOf(browserStorage()));
  const query = text.trim();
  const isAsking = query.length >= SEARCH_MIN_CHARS;
  const isAnswered = isAsking && !search.searching && search.refusal === null;
  const rows = isAsking ? (isAnswered ? matchesOf({ found: search.results, queue: shell.queue.data, known: shell.allTickets, text: query }) : []) : kept.matches.map((match) => withRun(match, shell.queue.data));
  return { search, query, asking: isAsking, rows, recent: !isAsking, recentUnreadable: isAsking ? null : kept.unreadable, nothingFound: isAnswered && rows.length === 0, retry: () => setAttempt((count) => count + 1) };
}

/** The keys the footer names. */
function KeyHints() {
  return (
    <div className="search-foot" aria-hidden="true">
      <span><kbd>↑</kbd> <kbd>↓</kbd> move</span>
      <span><kbd>Enter</kbd> open ticket</span>
      <span><kbd>⇧ Enter</kbd> view run</span>
      <span><kbd>Esc</kbd> close</span>
    </div>
  );
}

/**
 * The centred note of an empty result, or of a palette nothing was opened from yet.
 * @param props the note's props
 * @param props.title the note's title, or null for none
 */
function Note({ title }: Readonly<{ title: string | null }>) {
  return (
    <div className="search-note">
      {title === null ? null : <div className="search-note-title">{title}</div>}
      <div className="search-note-text">{SEARCH_HINT}</div>
    </div>
  );
}

/**
 * What the tracker answered when it could not search, with Retry; or why a ticket could not be opened.
 * @param props the refusal's props
 * @param props.title the bold words that open the refusal
 * @param props.sentence what went wrong
 * @param props.onRetry runs the search again, when a Retry is offered
 */
function Refusal({ title, sentence, onRetry }: Readonly<{ title: string; sentence: string; onRetry?: () => void }>) {
  return (
    <div role="alert" className="search-refusal">
      <div className="search-refusal-text"><strong>{title}</strong> {sentence}</div>
      {onRetry === undefined ? null : <button type="button" className="search-retry" onClick={onRetry}>Retry</button>}
    </div>
  );
}

/** The rows the palette draws while it asks: grey blocks, which do not shimmer for reduced motion (`.sk`). */
function SkeletonRows() {
  return (
    <>
      {SKELETON_WIDTHS.map((width) => (
        <SkeletonRow key={width} width={width} />
      ))}
    </>
  );
}

/**
 * One grey block row, as the palette draws while it asks.
 * @param props the row's props
 * @param props.width the class of the row's title width
 */
function SkeletonRow({ width }: Readonly<{ width: string }>) {
  return (
    <li aria-hidden="true" className="search-row search-skeleton-row">
      <div className="sk sk-search-dot" />
      <div className="search-skeleton-lines"><div className={`sk sk-search-title ${width}`} /><div className="sk sk-search-meta" /></div>
      <div className="sk sk-search-status" />
    </li>
  );
}

/**
 * One match: its status dot, key, title and "project · goal · owner", its status, and Open ticket (for an open ticket) and View run (for a ticket with a run).
 * Only the active row's actions are in the Tab order; on a screen with no hover every row shows them, to be tapped.
 * @param props the row's props
 * @param props.match the match the row shows
 * @param props.index the row's place in the list
 * @param props.active whether the row is the active one
 * @param props.context what every row needs of the palette
 */
function ResultRow({ match, index, active, context }: Readonly<{ match: Match; index: number; active: boolean; context: RowContext }>) {
  const status = statusOf(match, context.queue);
  const meta = metaOf(match.ticket);
  return (
    <li id={`search-option-${index}`} role="option" aria-selected={active} className="search-row" data-key={match.key} onMouseMove={() => context.onActive(index)}>
      <span aria-hidden="true" className={`search-dot ${status.tone}`} />
      <RowMain match={match} query={context.query} meta={meta} />
      <span className={`search-status ${status.tone}`}>{status.label}</span>
      <RowActions match={match} tabIndex={active ? 0 : -1} context={context} />
    </li>
  );
}

/**
 * The text of a row: its key and title on one line, and its meta line when it has one.
 * @param props the row's props
 * @param props.match the match the row shows
 * @param props.query the words to highlight
 * @param props.meta the row's meta line, or null
 */
function RowMain({ match, query, meta }: Readonly<{ match: Match; query: string; meta: string | null }>) {
  return (
    <div className="search-row-main">
      <RowLine match={match} query={query} />
      {meta === null ? null : <div className="search-meta"><Highlighted text={meta} query={query} /></div>}
    </div>
  );
}

/**
 * A row's key and title.
 * @param props the row's props
 * @param props.match the match the row shows
 * @param props.query the words to highlight
 */
function RowLine({ match, query }: Readonly<{ match: Match; query: string }>) {
  return (
    <div className="search-row-line">
      <span className="search-key"><Highlighted text={match.key} query={query} /></span>
      <span className="search-title"><Highlighted text={match.title} query={query} /></span>
    </div>
  );
}

/**
 * A row's Open ticket and View run actions.
 * @param props the row's props
 * @param props.match the match the row shows
 * @param props.tabIndex the tab index of the actions
 * @param props.context what every row needs of the palette
 */
function RowActions({ match, tabIndex, context }: Readonly<{ match: Match; tabIndex: number; context: RowContext }>) {
  return (
    <div className="search-actions">
      {match.ticket === null ? null : <button type="button" className="search-action" tabIndex={tabIndex} onClick={() => context.onOpen(match)}>Open ticket</button>}
      {match.run === null ? null : <a className="search-action" href={runHref(match.key)} tabIndex={tabIndex} onClick={() => context.onRun(match)}>View run</a>}
    </div>
  );
}

/**
 * `text` with the stretches that match `query` highlighted.
 * @param props the highlighted text's props
 * @param props.text the text to draw
 * @param props.query the words to highlight within it
 */
function Highlighted({ text, query }: Readonly<{ text: string; query: string }>) {
  return <>{partsOf(text, query).map((part, index) => (part.hit ? <mark key={index} className="search-hit">{part.text}</mark> : <span key={index}>{part.text}</span>))}</>;
}
