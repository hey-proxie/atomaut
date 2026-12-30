import type { TicketView } from "../../api/types.ts";
import type { Filters, Menu, Section, SegmentSource } from "../tickets-model.types.ts";
import type { Remembered } from "./use-remembered.types.ts";

/** The filters the person has chosen, remembered under `ui.html`'s own names, and the menus that choose them. */
export type FilterState = Readonly<{
  filters: Filters;
  setSearch: (search: string) => void;
  menus: (projectTickets: readonly TicketView[], universe: readonly TicketView[], pattern: RegExp | null) => Menu[];
  choose: (menu: Menu, itemId: string) => void;
}>;

/** The three remembered choices the filters read and change: Priority, Plan and labels. */
export type FilterMemories = Readonly<{ labels: Remembered; plan: Remembered; priorities: Remembered }>;

/** The list the page draws: the sections the filters leave, and what the Assignee group and the count are made from. */
export type ListView = Readonly<{ sections: readonly Section[]; source: SegmentSource | null; showsOwner: boolean; menus: readonly Menu[] }>;
