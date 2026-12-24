import { useCallback, useRef, useState, type RefObject } from "react";
import { NO_VIEWER } from "../../../src/ticket-mode/ticket-picking/assignee-filter.ts";
import { MenuChevron, SearchIcon } from "./icons.tsx";
import type { Menu, Segment } from "./tickets-model.ts";
import { useDismiss } from "./use-dismiss.ts";

/**
 * The search box: "Filter by key, title or project".
 * @param props what the search box holds
 * @param props.value the text in the box
 * @param props.onChange called with the text a person types
 */
export function SearchBox({ value, onChange }: Readonly<{ value: string; onChange: (value: string) => void }>) {
  return (
    <label className="search">
      <span className="visually-hidden">Filter by key, title or project</span>
      <SearchIcon />
      <input type="text" value={value} placeholder="Filter by key, title or project" onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

/**
 * The Assignee group: Mine, Anyone, Unassigned and each other person, with the count on the pressed one. It wraps at narrow widths.
 * @param props what the group offers
 * @param props.segments the choices, each with its text, whether it is pressed, and its count
 * @param props.signedIn whether a person is signed in, so Mine is offered
 * @param props.onChoose called with the scope of the choice a person presses
 */
export function AssigneeGroup({ segments, signedIn, onChoose }: Readonly<{ segments: readonly Segment[]; signedIn: boolean; onChoose: (scope: string) => void }>) {
  return (
    <div role="group" aria-label="Assignee" className="segments" {...(signedIn ? {} : { title: NO_VIEWER })}>
      {segments.map(({ scope, text, pressed, count }) => (
        <button key={scope} type="button" className="segment" aria-pressed={pressed} onClick={() => onChoose(scope)}>
          {text}
          {count === undefined ? null : <span className="segment-count">{count}</span>}
        </button>
      ))}
    </div>
  );
}

/**
 * One filter: a dashed button that opens a menu in the Run options popover's surface, with the filter's choices as checkable items and how many tickets each holds. A menu
 * that chooses several has checkboxes; the Plan menu chooses one, with radios. Escape and a click outside close it.
 * @param props what the filter offers
 * @param props.menu the filter's menu: its name and its items
 * @param props.onChoose called with the id of the item a person chooses
 */
export function FilterMenu({ menu, onChoose }: Readonly<{ menu: Menu; onChoose: (itemId: string) => void }>) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  return (
    <div className="menu-anchor" ref={anchor}>
      <FilterTrigger name={menu.name} open={open} trigger={trigger} onToggle={() => setOpen(!open)} />
      {open ? <MenuPanel menu={menu} onChoose={onChoose} close={close} anchor={anchor} trigger={trigger} /> : null}
    </div>
  );
}

function FilterTrigger({ name, open, trigger, onToggle }: Readonly<{ name: string; open: boolean; trigger: RefObject<HTMLButtonElement | null>; onToggle: () => void }>) {
  return (
    <button ref={trigger} type="button" className="ghost ghost-dashed" aria-expanded={open} aria-haspopup="true" onClick={onToggle}>
      {name}
      <MenuChevron />
    </button>
  );
}

type PanelProps = Readonly<{ menu: Menu; onChoose: (itemId: string) => void; close: () => void; anchor: RefObject<HTMLElement | null>; trigger: RefObject<HTMLElement | null> }>;

/**
 * The open menu: its items as native checkboxes or radios, closed by Escape or a click outside.
 * @param props what the open menu offers
 * @param props.menu the menu: its label and its items
 * @param props.onChoose called with the id of the item a person chooses
 * @param props.close closes the menu
 * @param props.anchor the element the menu is anchored to
 * @param props.trigger the button that opens the menu
 */
function MenuPanel({ menu, onChoose, close, anchor, trigger }: PanelProps) {
  useDismiss(close, anchor, trigger);
  return (
    <div role="group" aria-label={menu.label} className="popover menu-panel">
      <MenuItems menu={menu} onChoose={onChoose} />
    </div>
  );
}

function MenuItems({ menu, onChoose }: Readonly<{ menu: Menu; onChoose: (itemId: string) => void }>) {
  return <>{menu.items.map((item) => <MenuItemRow key={item.id} menu={menu} item={item} onChoose={onChoose} />)}</>;
}

function MenuItemRow({ menu, item, onChoose }: Readonly<{ menu: Menu; item: Menu["items"][number]; onChoose: (itemId: string) => void }>) {
  return (
    <label className="menu-item">
      <input type={menu.multiple ? "checkbox" : "radio"} name={menu.id} checked={item.chosen} onChange={() => onChoose(item.id)} />
      <span className="menu-item-text">{item.text}</span>
      {item.count === undefined ? null : <span className="menu-item-count">{item.count}</span>}
    </label>
  );
}
