/** A claimed row past the call threshold: its number, its session and the calls counted. */
export type RowCallSignal = { row: number; session: string; calls: number; };

/** The order the call-count signal makes, naming every row past the threshold. */
export type RowCallCountOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** The options of `liveClaudeTurns`: the folder of transcripts, the clock, and the age past which a transcript is not read. */
export type LiveTurnsOptions = { root?: string; now?: number; horizonMs?: number; };
