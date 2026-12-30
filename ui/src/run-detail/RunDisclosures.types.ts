import type { Disclosures, Proposal, TicketChange } from "./run-detail-model/disclosures.types.ts";
/** The props of the disclosures beside the callout: what the run has to say. */
export type RunDisclosuresProps = Readonly<{ disclosures: Disclosures }>;

/** The props of the note disclosure: its lines. */
export type NotedProps = Readonly<{ lines: readonly string[] }>;

/** The props of the proposed edit disclosure. */
export type ProposedEditProps = Readonly<{ proposal: Proposal }>;

/** The props of one labelled text of a proposed edit. */
export type EditTextProps = Readonly<{ label: string; text: string }>;

/** The props of the learns disclosure: its links. */
export type LearnsProps = Readonly<{ links: Disclosures["learns"] }>;

/** The props of one learns link: the link and its place in the list. */
export type LearnsLinkProps = Readonly<{ link: Disclosures["learns"][number]; index: number }>;

/** The props of the changed-ticket disclosure. */
export type ChangedProps = Readonly<{ change: TicketChange }>;

/** The props of one line of a ticket change. */
export type DiffLineProps = Readonly<{ line: TicketChange["lines"][number] }>;
