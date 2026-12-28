/** A holder of suite slot `slot` with no lease: the `label` it recorded, and how long it has held the slot, null when what it recorded cannot be read. `isUnread` says its process cannot be read, so whether it has a lease is not known. */
export type UnleasedHolder = Readonly<{ slot: number; label: string; heldMs: number | null; isUnread?: true }>;
