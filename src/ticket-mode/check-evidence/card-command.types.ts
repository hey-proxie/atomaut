import type { RunStatus } from "../board-view/view-types-and-filters.types.ts";

/** What a ticket's card says of its run: the status, its words, and the line under it, or null when the card has none. */
export type Card = Readonly<{ key: string; status: RunStatus; label: string; line: string | null }>;

/** The command's exit code, and what it prints: on stderr when it could not answer (`refused`), else on stdout. */
export type CardResult = Readonly<{ code: number; out: string; refused?: true }>;

/** Draws a card as the command prints it: as text, or as JSON. */
export type CardPrinter = (card: Card) => string;

/** What was asked for: the ticket, and how to print its card. */
export type CardRequest = Readonly<{ key: string; render: CardPrinter }>;

/** The review a test's pull request reads at its head, and what else the test gives it. */
export type ReviewedHead = Readonly<{ review: string; red?: string[]; pending?: string[] }>;

/** The files of a test instance: its host file and its state folder. */
export type InstanceFiles = Readonly<{ host: string; state: string }>;
