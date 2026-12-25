import type { Ensured } from "./codex-trust.types.ts";

/** A trust dialog as a pane reads it: the root it names (null when none is read) and whether `1. Trust and continue` is selected. */
export type TrustReading = Readonly<{ root: string | null; selected: boolean }>;

/**
 * What a pane shows: the first line of its dialog, its text (its question's lines and its choices, cut to the dialog text limit), and, for Codex's trust dialog, the root it names (null when no root is read) and
 * whether `1. Trust and continue` is the selected option.
 */
export type PaneDialog = Readonly<{ first: string; text: string; trust: TrustReading | null }>;

/** A trust dialog that names a root and has its `1. Trust and continue` option selected: the one a seat's head may be answered on. */
export type AnswerableTrust = { root: string; selected: boolean };

/** What `answerDialog` is given: the dialog seen, the trust answers so far, how to ensure a root is trusted, and how to press enter. */
export type AnswerDialogOptions = Readonly<{ seen: PaneDialog; answers: number; ensure: (root: string) => Ensured; press: () => Promise<boolean> }>;

/** What a test sets on the blocked port: the status herdr lists, the pane it reads, and whether a press or herdr fails. */
export type BlockedPortOptions = { status?: string; pane?: string; pressRefused?: boolean; herdrDown?: boolean };
