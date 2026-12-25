import type { Given, Pending } from "./use-changes.types.ts";
/** What the person types in the confirmation's inputs: each setting's value. */
export type Held = Record<string, string>;

/** Takes what the inputs hold next. */
export type HeldSetter = (next: Held) => void;

/** The props of the confirmation dialog: the change asked for, and what cancels or confirms it. */
export type ConfirmDialogProps = Readonly<{ pending: Pending; onCancel: () => void; onConfirm: (given: Given) => void }>;

/** The props of the dialog's body: the change, what is held, and how it is set. */
export type ConfirmBodyProps = Readonly<{ pending: Pending; held: Held; setHeld: HeldSetter }>;

/** The props of the dialog's inputs: the fields asked for, what is held, and how it is set. */
export type ConfirmFieldsProps = Readonly<{ fields: Pending["fields"]; held: Held; setHeld: HeldSetter }>;

/** The props of the dialog's footer: Cancel and the confirm button. */
export type ConfirmFootProps = Readonly<{ pending: Pending; held: Held; onCancel: () => void; onConfirm: (given: Given) => void }>;
