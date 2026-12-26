/** The props of the button that asks the instance before it opens its dialog: the promise of the answer. */
export type AskerProps = Readonly<{ answer: Promise<void> }>;

/** The phase of the button that asks: idle, waiting for the instance, or open. */
export type AskPhase = "idle" | "asking" | "open";

/** The props of the test dialog: what closes it. */
export type TestDialogProps = Readonly<{ close: DialogClose }>;

/** What closes a dialog. */
export type DialogClose = () => void;

/** The ref of a dialog's element: the element while it is drawn, or null. */
export type DialogRef = { current: HTMLElement | null };

/** Gives the focus back to the element that opened the dialog. */
export type FocusRestore = () => void;

/** The element outside a dialog that last had the focus, which a dialog gives the focus back to. */
export type FocusMemory = { lastOutside: HTMLElement | null };
