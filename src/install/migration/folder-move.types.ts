/** A folder that took a new name: where it was and where it goes. */
export type FolderPaths = Readonly<{ old: string; next: string }>;

/** Takes what is at an old path away, to where the link will lead. */
export type TakeAway = () => void;
