/** A directory of transcripts, read `depth` directories down; an optional one that is absent holds none. */
export type TranscriptRoot = { dir: string; depth: number; optional?: boolean };
