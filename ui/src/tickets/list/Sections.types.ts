import type { QueueView } from "../../api/types.ts";
import type { Section } from "../tickets-model.types.ts";
import type { RowContext } from "./TicketRow.types.ts";

/** What a section needs of the page besides its rows' context: which sections are open, and how a section is opened or closed. */
export type SectionsContext = Readonly<{ row: RowContext; open: ReadonlySet<string>; toggleSection: (status: string) => void; queue: QueueView | null }>;

/** The props of the list: the sections, one per status, and what the page gives each. */
export type SectionsProps = Readonly<{ sections: readonly Section[]; context: SectionsContext }>;

/** The props of one section, or of what a section draws: the status's section, and what the page gives it. */
export type SectionProps = Readonly<{ section: Section; context: SectionsContext }>;

/** The props of a section's header: the status's section, whether it is open, and what the page gives it. */
export type SectionHeadProps = Readonly<{ section: Section; open: boolean; context: SectionsContext }>;

/** The props of a section's collapse button: the status, whether it is open, and what the page gives it. */
export type FoldButtonProps = Readonly<{ status: string; open: boolean; context: SectionsContext }>;
