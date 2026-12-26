import { SkeletonBlock } from "../lifecycle/Skeleton.tsx";
import { PlusIcon } from "./icons.tsx";
import type { HeaderTitleProps, NewTicketButtonProps, TicketsHeaderProps } from "./TicketsHeader.types.ts";

/**
 * The page's header: the h1, the count, Expand all, and New ticket, which opens the dialog. On a phone it is one row, the count under the h1, and Expand all reads Expand.
 * @param props the header's content
 * @param props.count the count's words ("37 assigned to you"), or null while the tickets load
 * @param props.allOpen whether Expand all reads "Collapse all"
 * @param props.foldable whether Expand all does anything, which it does not while the list is not drawn
 * @param props.onFold toggles every section open or closed
 * @param props.writer whether this instance writes tickets, which New ticket needs
 * @param props.onNewTicket opens the New ticket dialog, or is missing when New ticket is drawn disabled
 * @param props.pausedFor the name of the SSH connection that cannot be reached, or left out while it can
 * @param props.lastKnown whether the tickets drawn are the last known ones
 */
export function TicketsHeader({ count, allOpen, foldable, onFold, writer, onNewTicket, pausedFor, lastKnown = false }: TicketsHeaderProps) {
  return (
    <div className="page-header tickets-header">
      <HeaderTitle count={count} lastKnown={lastKnown} />
      <button type="button" className="ghost" disabled={!foldable} onClick={onFold}><span>{allOpen ? "Collapse" : "Expand"}<span className="header-long"> all</span></span></button>
      {writer ? <NewTicketButton onNewTicket={onNewTicket} pausedFor={pausedFor} /> : null}
    </div>
  );
}

function HeaderTitle({ count, lastKnown }: HeaderTitleProps) {
  return (
    <div className="page-header-title">
      <h1 className="page-heading">Tickets</h1>
      {count === null ? <SkeletonBlock shape="count" /> : <span className="page-count">{count}</span>}
      {lastKnown ? <span className="pill-tag pill-tag-warn">Last known</span> : null}
    </div>
  );
}

function NewTicketButton({ onNewTicket, pausedFor }: NewTicketButtonProps) {
  return (
    <button type="button" className="primary primary-small" disabled={onNewTicket === undefined} onClick={onNewTicket} {...(pausedFor === undefined ? {} : { title: `Paused until ${pausedFor} is reachable` })}>
      <PlusIcon />
      New ticket
    </button>
  );
}
