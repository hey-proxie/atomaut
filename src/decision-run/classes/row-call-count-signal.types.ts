/** An action that carries the text it posts: the reason or the assessment. */
export type ActionText = { text: string };

/** What the tier test reads back: the tier the run started at, and the questions the provider was asked. */
export type TierReading = { tier: string | undefined; asked: string[] };
