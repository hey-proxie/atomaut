/** Where the runs' slice of the host is, or null when there is none. */
export type SliceDirectory = () => Promise<string | null>;
