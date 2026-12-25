/** The props of the Project and Goal chips' row: whether the dialog is open, and how to open it. */
export type ScopeChipRowProps = Readonly<{ open: boolean; onOpen: () => void }>;

/** The props of one chip: what it chooses, what is chosen, whether the dialog is open, and how to open it. */
export type ChipProps = Readonly<{ kind: string; value: string; open: boolean; onOpen: () => void }>;

/** The props of the Project and goal dialog's parts that close it. */
export type ScopeCloseProps = Readonly<{ onClose: () => void }>;
