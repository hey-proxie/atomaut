import { useCallback, useEffect, useRef, useState } from "react";

import type { ConfigView, QueueView } from "../api/types.ts";
import { CloseIcon } from "../new-ticket/icons.tsx";
import { ticketHrefOf } from "../new-ticket/new-ticket-model.ts";
import { ALL_FINISHED } from "../new-ticket/use-writer-runs.ts";
import { BellIcon } from "../shell/icons.tsx";
import { useShell } from "../shell/ShellProvider.tsx";
import type { CentreViewProps, CloseAndFocusArguments, CloseOnEscapeArguments, EmptyNoticeProps, EscapeCloseArguments, FiledRowProps, FiledTicketsProps, FilterTabsProps, ItemProps, NotificationStatusProps, PanelFiltersProps, PanelHeadProps, PanelListProps, PanelProps, PanelRefusalProps, QueueingNoteProps, SendQueueArguments } from "./NotificationCentre.types.ts";
import { agoOf, bellLabelOf, clearLabelOf, countsOf, emptyOf, filtered, FILTERS, notificationsOf } from "./notifications-model.ts";
import type { NotificationFilter, QueueReading } from "./notifications-model.types.ts";
import { useArrivals } from "./use-arrivals.ts";

/** The time the ages are counted to, read again every half minute while the panel is open. */
const AGE_REFRESH_MS = 30_000;

const isEscape = (event: KeyboardEvent): boolean => event.key === "Escape" && !event.defaultPrevented;
/**
 * A control that takes Escape for itself, as the ticket search does.
 * @param target the element the key went to
 */
const isKeepingEscape = (target: EventTarget | null): boolean => target instanceof HTMLElement && target.matches("input, textarea, select, [contenteditable]");

/**
 * The bell in the sidebar's head and the panel under it, on every page: the finished new-ticket requests with what each filed or why it failed, cleared one at a time or all at once.
 * A request that finishes while the page is open opens the panel, without taking the focus from where the person is. Escape closes the panel wherever the focus is, as the panel may have opened by itself: a field keeps its own Escape, and the focus goes back to the bell from the panel. A paused connection, or runs that are the tab's kept copy, wait for the instance's own answer before anything is cleared. The panel is anchored to the sidebar (`shell.css`).
 */
export function NotificationCentre() {
  const { writers, unreachable, queue, config } = useShell();
  const [isOpen, setOpen] = useState(false);
  const bell = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const openPanel = useCallback(() => setOpen(true), []);
  const fresh = useArrivals(writers.runs, openPanel);
  useEscapeClose({ isOpen, setOpen, bell, panel });
  const items = notificationsOf(writers.runs, fresh, queueReadingOf(queue.data, config));
  const paused = unreachable !== null || writers.cached;
  return <CentreView isOpen={isOpen} setOpen={setOpen} bell={bell} panel={panel} items={items} paused={paused} writers={writers} />;
}

function CentreView({ isOpen, setOpen, bell, panel, items, paused, writers }: CentreViewProps) {
  return (
    <>
      <button ref={bell} type="button" className="bell" aria-label={bellLabelOf(items.length)} aria-haspopup="dialog" aria-expanded={isOpen} title="Notifications" onClick={() => setOpen(!isOpen)}>
        <BellIcon />
        {items.length === 0 ? null : <span className="bell-badge" aria-hidden="true">{items.length}</span>}
      </button>
      {isOpen ? <Panel ref={panel} items={items} busy={paused} acting={writers.acting} refusal={writers.refusal} onClear={writers.dismiss} onClearAll={writers.dismissFinished} onHideRefusal={writers.dismissRefusal} onClose={() => closeAndFocus({ setOpen, bell })} /> : null}
    </>
  );
}

function closeAndFocus({ setOpen, bell }: CloseAndFocusArguments) {
  setOpen(false);
  bell.current?.focus();
}

function useEscapeClose({ isOpen, setOpen, bell, panel }: EscapeCloseArguments) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeydown = (event: KeyboardEvent) => closeOnEscape({ event, setOpen, bell, panel });
    document.addEventListener("keydown", onKeydown);
    return () => document.removeEventListener("keydown", onKeydown);
  }, [isOpen, setOpen, bell, panel]);
}

function closeOnEscape({ event, setOpen, bell, panel }: CloseOnEscapeArguments) {
  const isInside = event.target instanceof Node && (panel.current?.contains(event.target) === true || bell.current === event.target);
  const isIgnored = !isEscape(event) || (!isInside && isKeepingEscape(event.target));
  if (isIgnored) return;
  setOpen(false);
  if (isInside) bell.current?.focus();
}

/**
 * What the notifications read of the live queue: the keys it holds, none before it is read, and whether the board plans.
 * @param queue the live queue, or null before it is read
 * @param config the board's config, or null before it is read
 */
function queueReadingOf(queue: QueueView | null, config: ConfigView | null): QueueReading {
  return { keys: queue === null ? null : new Set(queue.entries.map((entry) => entry.ticket.key)), planner: config?.planner === true };
}

/**
 * The panel: its title and Clear all, the filters with their counts, and the list, or what to say when there is nothing to list. On a phone, where it fills the screen over the bell, it has a Close
 * button of its own; it is not drawn at a wider screen, where the bell beside the panel closes it.
 * @param props the panel's props
 * @param props.ref the panel's element, which the bell checks a press against
 * @param props.items the notifications the panel lists
 * @param props.busy whether the clear buttons are disabled while the connection is paused or cached
 * @param props.acting the ids of the notifications and the batch being cleared
 * @param props.refusal the server's refusal to show, or null
 * @param props.onClear clears one notification by id
 * @param props.onClearAll clears every finished notification
 * @param props.onHideRefusal hides the refusal
 * @param props.onClose closes the panel
 */
function Panel({ ref, items, busy, acting, refusal, onClear, onClearAll, onHideRefusal, onClose }: PanelProps) {
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const now = useNow();
  return (
    <div ref={ref} role="dialog" aria-label="Notifications" className="notifications">
      <PanelHead items={items} busy={busy} acting={acting} onClearAll={onClearAll} onClose={onClose} />
      <PanelFilters items={items} filter={filter} setFilter={setFilter} />
      <PanelRefusal refusal={refusal} onHideRefusal={onHideRefusal} />
      <PanelList items={items} filter={filter} now={now} busy={busy} acting={acting} onClear={onClear} />
    </div>
  );
}

function PanelHead({ items, busy, acting, onClearAll, onClose }: PanelHeadProps) {
  return (
    <div className="notifications-head">
      <span className="notifications-title">Notifications</span>
      <div className="notification-spacer" />
      <button type="button" className="notifications-clear-all" disabled={items.length === 0 || busy || acting.has(ALL_FINISHED)} onClick={onClearAll}>Clear all</button>
      <button type="button" className="notifications-close" aria-label="Close notifications" onClick={onClose}><CloseIcon /></button>
    </div>
  );
}

function PanelFilters({ items, filter, setFilter }: PanelFiltersProps) {
  return (
    <div className="notifications-filters">
      <FilterTabs items={items} filter={filter} setFilter={setFilter} />
    </div>
  );
}

function FilterTabs({ items, filter, setFilter }: FilterTabsProps) {
  const counts = countsOf(items);
  return (
    <div role="group" aria-label="Filter notifications" className="notifications-tabs">
      {FILTERS.map(({ id, label }) => (
        <button key={id} type="button" className="notifications-tab" aria-pressed={filter === id} onClick={() => setFilter(id)}>
          {label} <span className="notifications-tab-count">{counts[id]}</span>
        </button>
      ))}
    </div>
  );
}

function PanelRefusal({ refusal, onHideRefusal }: PanelRefusalProps) {
  if (refusal === null) return null;
  return (
    <div role="alert" className="notifications-refusal">
      <span>{refusal}</span>
      <button type="button" className="notifications-refusal-hide" onClick={onHideRefusal}>Hide message</button>
    </div>
  );
}

function PanelList({ items, filter, now, busy, acting, onClear }: PanelListProps) {
  const shown = filtered(items, filter);
  const empty = emptyOf(filter, items.length);
  return (
    <ul className="notifications-list">
      {shown.map((item) => <NotificationItem key={item.id} item={item} now={now} busy={busy || acting.has(item.id) || acting.has(ALL_FINISHED)} onClear={onClear} />)}
      {shown.length > 0 ? null : <EmptyNotice title={empty.title} note={empty.note} />}
    </ul>
  );
}

function EmptyNotice({ title, note }: EmptyNoticeProps) {
  return (
    <li className="notifications-empty">
      <div className="notifications-empty-title">{title}</div>
      <div className="notifications-empty-note">{note}</div>
    </li>
  );
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), AGE_REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * One notification: how it ended, who wrote it and when, the request, why it failed, the tickets it filed, and how their queueing went.
 * @param props the notification and what the list gives it
 * @param props.item the notification the row draws
 * @param props.now the time the ages are counted to
 * @param props.busy whether its clear button is disabled
 * @param props.onClear clears the notification by id
 */
function NotificationItem({ item, now, busy, onClear }: ItemProps) {
  return (
    <li className={`notification${item.fresh ? " notification-new" : ""}`}>
      <NotificationHead item={item} now={now} busy={busy} onClear={onClear} />
      <div className="notification-text">{item.text}</div>
      {item.note === null ? null : <div className="notification-text">{item.note}</div>}
      {item.failure === null ? null : <div className="notification-failure">{item.failure}</div>}
      <FiledTickets item={item} />
      {item.queueing === null ? null : <QueueingNote queueing={item.queueing} busy={busy} />}
    </li>
  );
}

function NotificationHead({ item, now, busy, onClear }: ItemProps) {
  return (
    <div className="notification-head">
      <NotificationStatus item={item} />
      <div className="notification-spacer" />
      <span className="notification-when">{agoOf(item.at, now)}</span>
      <button type="button" className="notification-clear" aria-label={clearLabelOf(item, now)} title="Clear" disabled={busy} onClick={() => onClear(item.id)}><CloseIcon /></button>
    </div>
  );
}

function NotificationStatus({ item }: NotificationStatusProps) {
  const isFailed = item.outcome === "failed";
  return (
    <>
      <span className={`notification-dot notification-dot-${item.outcome}`} aria-hidden="true" />
      <strong className={`notification-label notification-label-${item.outcome}`}>{isFailed ? "Failed" : "Done"}</strong>
      {item.fresh ? <span className="notification-chip">New</span> : null}
      <span className="notification-by">{item.headline}</span>
    </>
  );
}

function FiledTickets({ item }: FiledTicketsProps) {
  if (item.tickets.length === 0) return null;
  return (
    <div className="notification-made">
      <div className="notification-made-title">Filed by this request</div>
      {item.tickets.map((ticket) => <FiledRow key={ticket.key} ticket={ticket} queued={item.queuedKeys.has(ticket.key)} />)}
    </div>
  );
}

/**
 * How the queueing a request asked for went: what its tickets were queued on, or the amber note with the run's reason and "Queue them", which sends the keys the queue does not
 * hold yet to `POST /api/queue` on the request's stamped choice. The note goes once the queue holds them all. A refusal is said in the note, in the server's words.
 * @param props the queueing note's props
 * @param props.queueing how the queueing went, and the keys and choice to queue them with
 * @param props.busy whether the note's button is disabled
 */
function QueueingNote({ queueing, busy }: QueueingNoteProps) {
  const { client, queue } = useShell();
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  if (queueing.queued) return <div className="notification-queued">{queueing.text}</div>;
  return (
    <div className="notification-not-queued">
      <span className="notification-not-queued-text">{queueing.reason}{refusal === null ? null : <span role="alert"> Not queued: {refusal}</span>}</span>
      <button type="button" className="notification-queue-them" disabled={busy || sending} aria-busy={sending} onClick={() => void sendQueue({ client, queue, queueing, setSending, setRefusal })}>Queue them</button>
    </div>
  );
}

async function sendQueue({ client, queue, queueing, setSending, setRefusal }: SendQueueArguments): Promise<void> {
  setSending(true);
  setRefusal(null);
  const answer = await client.enqueue(queueing.keys, queueing.choice);
  setSending(false);
  if (!answer.ok) return setRefusal(answer.refusal);
  queue.refresh();
}

/**
 * A ticket the request filed: its key and a one-line title, linked to the tracker when the board has its address, and marked Queued while the queue holds it. A ticket the
 * board could not read back shows its key alone.
 * @param props the filed row's props
 * @param props.ticket the ticket the request filed
 * @param props.queued whether the queue holds the ticket
 */
function FiledRow({ ticket, queued }: FiledRowProps) {
  const href = ticketHrefOf(ticket);
  const content = (
    <>
      <span className="notification-ticket-key">{ticket.key}</span>
      {ticket.title === undefined ? null : <span className="notification-ticket-title" title={ticket.title}>{ticket.title}</span>}
      {queued ? <span className="notification-ticket-queued">Queued</span> : null}
    </>
  );
  return href === "" ? <div className="notification-ticket">{content}</div> : <a className="notification-ticket" href={href} target="_blank" rel="noreferrer">{content}</a>;
}
