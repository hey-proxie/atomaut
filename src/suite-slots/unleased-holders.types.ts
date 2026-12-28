/** A holder of suite slot `slot` with no lease: the `label` it recorded, and how long it has held the slot, null when what it recorded cannot be read. `isUnread` says its process cannot be read, so whether it has a lease is not known. */
export type UnleasedHolder = Readonly<{ slot: number; label: string; heldMs: number | null; isUnread?: true }>;

/** Where a holder's process is read: the `directory` that stands for `/proc`, and the `pause` between two reads of an empty `environ`. */
export type HolderProc = Readonly<{ directory: string; pause: (ms: number) => void }>;

/** A made `/proc` of a test, whose `pauses` counts the calls of its `pause`. */
export type MadeProc = HolderProc & Readonly<{ pauses: () => number }>;

/** Whether the process first looked at is still the one there. */
export type ProcessCheck = () => boolean;
