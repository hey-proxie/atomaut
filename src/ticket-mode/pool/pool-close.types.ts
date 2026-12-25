/** The closes that are out, so a start can wait for them. Each ends by itself and never rejects. */
export type WorkspaceCloses = Set<Promise<void>>;

/** What a caller is told when herdr refuses a close: the error herdr gave. */
export type CloseRefused = (error: unknown) => void;
