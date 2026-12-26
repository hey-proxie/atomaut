/** What an utterance asks of the listener: wake it, stop it, or put it to sleep. */
export type IntentKind = "wake" | "stop" | "sleep";

/** `rest` is what follows a wake phrase, in the transcript's own words and punctuation; empty for any other kind. */
export type Match = Readonly<{ kind: IntentKind | null; rest: string }>;

/** `match` reads a whole utterance; `wakeWithin` finds the wake phrase anywhere in one, for a sleeping listener, whose utterance can begin with other talk in the room before "hey Claude". */
export type IntentMatcher = Readonly<{ match(transcript: string): Match; wakeWithin?(transcript: string): Match }>;

/** A word of a transcript, folded, with the place in the transcript where it ends. */
export type Word = Readonly<{ word: string; end: number }>;

/** The phrases of each kind of intent, each split into its words. */
export type Phrases = Readonly<Record<IntentKind, readonly (readonly string[])[]>>;

/** The project's wake and stop phrases, from its settings. */
export type IntentSettings = Readonly<{ wakePhrases: readonly string[]; stopPhrases: readonly string[] }>;
