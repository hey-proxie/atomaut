import type { Dialog } from "./pane-dialog-read.types.ts";
/** The dialog text each session was last raised for, by label. */
export type Memory = Record<string, string>;
/** A order the raise sends: who it is for, and its text. */
export type OwnerOrder = { owner: string; text: string; };
/** How a test says whether the owner takes an order: a boolean, or a function of the owner's label. */
export type TickAccept = { accept?: boolean | ((owner: string) => boolean) };
/** Puts back what a test replaced on stderr. */
export type StderrRestore = () => void;
/** What one tick of the raising decided: the memory to keep, and who was sent an order, refused or unread. */
export type Raising = {
  /** the memory to keep */
  raised: Memory;
  /** sessions an order was accepted for this tick */
  sent: { label: string; owner: string; dialog: Dialog }[];
  /** sessions whose dialog the order could not be accepted for: not remembered, so the next tick tries again */
  refused: string[];
  /** sessions whose pane could not be read: their memory is kept as it was */
  unread: string[];
};
/** What one session's reading added to the tick's raising. */
export type RaisingNote = { unread?: boolean; raised?: string; sent?: { label: string; owner: string; dialog: Dialog; }; refused?: boolean; };
/** Reads a file's text by its path. */
export type TextReader = (path: string) => string;
/** The reads, the memory, the order and the report that one roster label's reading uses. */
export type RosterLabelSeams = { label: string; read: (label: string) => string | null; memory: Memory; order: (owner: string, text: string) => boolean; report: (line: string) => void; };
/** The order to send for one dialog, and the seams that send it and report a failure. */
export type OrderSentSeams = { label: string; owner: string; dialog: Dialog; order: (owner: string, text: string) => boolean; report: (line: string) => void; };

/** The session whose pane shows a dialog, the seat the order goes to, and the dialog read from the pane. */
export type DialogOrderParts = { label: string; owner: string; dialog: Dialog };

/** The options of raisePaneDialogs: the sessions to read, how each pane is read, the memory, the order and the report. */
export type RaisePaneDialogsOptions = {
  roster: readonly { label: string }[]; read: (label: string) => string | null; memory: Memory;
  order: (owner: string, text: string) => boolean; report?: (line: string) => void;
};
