/** `unknown` is a file or key that cannot be read or is refused: nothing is loaded or unloaded on it, so a typing mistake never closes a working microphone. */
export type ListenerWanted = "on" | "off" | "unknown";

/** The host file read: its path, the home that anchors secret paths, and an optional reader of a file's text. */
export type WantedSite = { hostPath: string; home: string; read?: (path: string) => string };

/** A ticket-only host file, whose `tickets` section holds the messaging switch. */
export type TicketOnlyHost = { tickets: Record<string, unknown> };

/** The checkout and settings folder of a project host's primary project. */
export type PrimaryFolders = { checkout: string; settings: string };

/** A host file that names its primary project by id. */
export type HostWithPrimary = { primary?: unknown };
