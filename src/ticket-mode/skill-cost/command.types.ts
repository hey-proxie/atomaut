/** One message's usage in a made-up turn, and the model that answered it. */
export type Usage = { input?: number; output?: number; read?: number; written?: number; model?: string };

/** One made-up session: its transcript's lines, its helpers' and when it was changed. */
export type ProjectSession = { lines: string[]; helpers?: string[][]; modified?: number };
