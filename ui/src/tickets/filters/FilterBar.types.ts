import type { RefObject } from "react";

import type { Menu, Segment } from "../tickets-model.types.ts";

/** The props of the search box: the text in it, and what a typed change does. */
export type SearchBoxProps = Readonly<{ value: string; onChange: (value: string) => void }>;

/** The props of the Assignee group: the choices, whether a person is signed in, and what a choice does. */
export type AssigneeGroupProps = Readonly<{ segments: readonly Segment[]; signedIn: boolean; onChoose: (scope: string) => void }>;

/** The props of a filter's menu button: the filter's menu, and what a chosen item does. */
export type FilterMenuProps = Readonly<{ menu: Menu; onChoose: (itemId: string) => void }>;

/** The props of a filter's dashed button: its name, whether its menu is open, the button's ref, and what toggles the menu. */
export type FilterTriggerProps = Readonly<{ name: string; open: boolean; trigger: RefObject<HTMLButtonElement | null>; onToggle: () => void }>;

/** The props of the open menu: the menu, what a chosen item does, and what closes the menu and the elements it is anchored to. */
export type MenuPanelProps = Readonly<{ menu: Menu; onChoose: (itemId: string) => void; close: () => void; anchor: RefObject<HTMLElement | null>; trigger: RefObject<HTMLElement | null> }>;

/** One item of a filter's menu. */
export type MenuItem = Menu["items"][number];

/** The props of the items of a menu: the menu, and what a chosen item does. */
export type MenuItemsProps = Readonly<{ menu: Menu; onChoose: (itemId: string) => void }>;

/** The props of one item row of a menu: the menu, the item, and what a chosen item does. */
export type MenuItemRowProps = Readonly<{ menu: Menu; item: MenuItem; onChoose: (itemId: string) => void }>;
