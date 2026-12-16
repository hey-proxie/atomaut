// @ts-check
/**
 * module: what an utterance asks of the listener itself: wake, stop or sleep, by matching the transcript (HEY-70)
 *
 * BEHIND AN INTERFACE (`IntentMatcher`), so that a wake-word engine can replace transcript matching. A stop and a sleep are the WHOLE utterance, with only
 * filler words around them ("okay, stop"), so "don't stop the deploy" is a message. A wake phrase is its start, and what follows it is returned as Whisper wrote it.
 */

export type IntentKind = "wake" | "stop" | "sleep";
/** `rest` is what follows a wake phrase, in the transcript's own words and punctuation; empty for any other kind. */
export type Match = Readonly<{ kind: IntentKind | null; rest: string }>;
/** `match` reads a whole utterance; `wakeWithin` finds the wake phrase anywhere in one, for a sleeping listener, whose utterance can begin with other talk in the room before "hey Claude". */
export type IntentMatcher = Readonly<{ match(transcript: string): Match; wakeWithin?(transcript: string): Match }>;

/** What Whisper often writes for "Claude". */
const ALIASES = new Set(["cloud", "clod", "claud", "clawed", "klaud"]);
const WORD = /[\p{L}\p{N}_]+(?:['’][\p{L}\p{N}]+)*/gu;
/** What puts the listener to sleep until the wake phrase: the whole utterance, so "stop listening to that podcast" is a message. */
const SLEEP_PHRASES = Object.freeze([
  "goodbye", "good bye", "bye", "stop listening", "can stop listening", "go to sleep", "can go to sleep", "thats all", "thats all for now", "thats it for now",
]);
/** Words said around a sleep phrase that do not change it: "okay, thanks, you can stop listening now, Claude". */
const SLEEP_FILLER = Object.freeze(["okay", "ok", "thanks", "thank", "you", "cheers", "alright", "right", "great", "claude", "please", "now", "so"].map((word) => [word]));

/** Words said around a stop phrase that do not change it: "okay, stop", "stop, stop, please", "Claude, just stop now". */
const STOP_FILLER = Object.freeze(["okay", "ok", "claude", "please", "now", "just", "no", "alright", "right", "wait", "sorry", "hey"].map((word) => [word]));

type Word = Readonly<{ word: string; end: number }>;
type Phrases = Readonly<Record<IntentKind, readonly (readonly string[])[]>>;

/** The words of `text`: lower case, without punctuation, with every spelling of "Claude" folded to it. */
export const wordsOf = (text: string): string[] => foldedWords(text).map(({ word }) => word);

/** A matcher of the project's wake and stop phrases, taken from `settings`. */
export function createIntentMatcher(settings: Readonly<{ wakePhrases: readonly string[]; stopPhrases: readonly string[] }>): IntentMatcher {
  const phrases: Phrases = { wake: settings.wakePhrases.map(wordsOf), stop: settings.stopPhrases.map(wordsOf), sleep: SLEEP_PHRASES.map(wordsOf) };
  return { match: (transcript) => matchOf(transcript, phrases), wakeWithin: (transcript) => wakeWithin(transcript, phrases.wake) };
}

/** What `transcript` asks, by `phrases`. */
function matchOf(transcript: string, phrases: Phrases): Match {
  const found = foldedWords(transcript);
  const words = found.map(({ word }) => word);
  const whole = (["sleep", "stop"] as const).find((kind) => (kind === "sleep" ? isSleep(words, phrases.sleep) : isPhraseWithFiller(words, phrases.stop, STOP_FILLER)));
  if (whole !== undefined) return { kind: whole, rest: "" };
  const woke = phrases.wake.find((phrase) => startsWith(words, phrase));
  return woke === undefined ? { kind: null, rest: "" } : { kind: "wake", rest: textAfter(transcript, found[woke.length - 1].end) };
}

/** The first of the `wakes` phrases anywhere in `transcript`, with what follows it; no match when none is in it. */
function wakeWithin(transcript: string, wakes: Phrases["wake"]): Match {
  const found = foldedWords(transcript);
  const words = found.map(({ word }) => word);
  for (let at = 0; at < words.length; at += 1) {
    const woke = wakes.find((phrase) => startsWith(words.slice(at), phrase));
    if (woke !== undefined) return { kind: "wake", rest: textAfter(transcript, found[at + woke.length - 1].end) };
  }
  return { kind: null, rest: "" };
}

function foldedWords(text: string): Word[] {
  return [...text.matchAll(WORD)].map((found) => {
    const word = found[0].toLowerCase().replace(/['’]/g, "");
    return { word: ALIASES.has(word) ? "claude" : word, end: found.index + found[0].length };
  });
}

/** Whether `words` is not empty and is one or more of `phrases`, and nothing else. */
const isWhole = (words: readonly string[], phrases: readonly (readonly string[])[]): boolean => words.length > 0 && isMadeOf(words, phrases);

/** Whether `words` is one of the `sleep` phrases, alone or with the {@link SLEEP_FILLER} said around it, and nothing else. */
const isSleep = (words: readonly string[], sleep: readonly (readonly string[])[]): boolean => isPhraseWithFiller(words, sleep, SLEEP_FILLER);

/** Whether `words` holds one of `phrases`, and is made of them and the `filler` said around them, and nothing else. */
function isPhraseWithFiller(words: readonly string[], phrases: readonly (readonly string[])[], filler: readonly (readonly string[])[]): boolean {
  const hasPhrase = words.some((_, at) => phrases.some((phrase) => startsWith(words.slice(at), phrase)));
  return hasPhrase && isWhole(words, [...phrases, ...filler]);
}

/** Whether `words` is one or more of `phrases` and nothing else ("stop, stop"). Each place is tried once, however the phrases overlap. */
function isMadeOf(words: readonly string[], phrases: readonly (readonly string[])[]): boolean {
  const reached = new Set([0]);
  for (let at = 0; at < words.length; at += 1) {
    const lengths = reached.has(at) ? endsFrom(words.slice(at), phrases) : [];
    lengths.forEach((length) => reached.add(at + length));
  }
  return reached.has(words.length);
}

/** The lengths of the `phrases` that `words` starts with. */
function endsFrom(words: readonly string[], phrases: readonly (readonly string[])[]): number[] {
  return phrases.filter((phrase) => startsWith(words, phrase)).map((phrase) => phrase.length);
}

const startsWith = (words: readonly string[], phrase: readonly string[]): boolean => phrase.every((word, at) => words[at] === word);

/** `transcript` from `end` on, without the punctuation that joined it to what came before. */
const textAfter = (transcript: string, end: number): string => transcript.slice(end).replace(/^[^\p{L}\p{N}#]+/u, "").trim();

/** Words a person trails off on: a sentence that ends on one of them is not finished, whatever full stop Whisper put after it. */
const TRAILING_WORDS = new Set(["and", "but", "or", "so", "because", "the", "a", "an", "to", "of", "with", "if", "then", "that", "which", "um", "uh", "er", "like", "my", "your", "is", "are"]);

/**
 * Whether `transcript` reads as a finished turn: it ends with a full stop, a question mark or an exclamation mark, not with an ellipsis, and its last word is not one a person trails off on. It is a reading of
 * the words only; the listener asks it after a short pause, and a turn it calls unfinished still ends after the full pause.
 */
export function soundsFinished(transcript: string): boolean {
  const text = transcript.trim();
  if (!/[.?!]["')\]]*$/u.test(text) || /(?:\.\.\.|…)["')\]]*$/u.test(text)) return false;
  const words = wordsOf(text);
  return words.length > 0 && !TRAILING_WORDS.has(words[words.length - 1]);
}
