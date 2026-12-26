/** A herdr call as the port makes it: its arguments in, the text herdr prints out. */
export type HerdrCall = (arguments_: string[]) => Promise<string>;

/** A pane the port could not read: the words that say why. */
export type UnreadPane = { unread: string };

/** A workspace herdr lists, as far as its label goes. */
export type WorkspaceLabel = { label?: unknown };
