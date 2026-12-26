/** One utterance: its audio (pre-roll and trailing silence included), how long somebody spoke in it, the mean level of that voiced part in dBFS, and whether it began over a playing reply. */
export type Segment = Readonly<{ samples: Int16Array; voicedMs: number; level: number; overPlayback: boolean }>;
