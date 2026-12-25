/** An upload to save: its address, its attachment's title or null, and its place in the list of downloads, from 1. */
export type PendingUpload = Readonly<{ url: string; title: string | null; position: number }>;
