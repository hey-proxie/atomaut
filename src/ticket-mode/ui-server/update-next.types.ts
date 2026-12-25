/** What the rule reads of the tool folder. A test passes its own; {@link toolFolderReads} reads the real one. */
export type UpdateReads = Readonly<{
  /** The process id `update.lock` names, or null when there is no lock. */
  lockHolder: () => number | null;
  /** Whether that process is running. */
  alive: (pid: number) => boolean;
  /** The names of the folders in `versions/` that are being built (they end `.partial`), without the ending. */
  building: () => readonly string[];
  /** The version `current` names, or null when there is no link. */
  current: () => string | null;
}>;

/** A read of the version an update names: that version, or null when it names none. */
export type NextVersionRead = () => string | null;
