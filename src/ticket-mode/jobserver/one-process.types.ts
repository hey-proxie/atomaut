/** The words that follow a program's name. */
type Words = readonly string[];

/** A program that starts another: the words of the command it starts, from the words after its own name, or null when they are not read. */
export type Wrapper = (words: Words) => Words | null;

/** What a wrapper program gives of the command it starts: `words` is null when they are not read. */
export type WrappedWords = Readonly<{ words: readonly string[] | null }>;

/** A command known to run one process at a time: the words it is named by, from its program's base name and the words after it, or null when it is not this one. */
export type KnownCommand = (program: string, words: Words) => string | null;

/** The options a wrapper takes: the `flags` that are one word, the `valued` ones that take the next word, and what an `attached` value looks like. */
export type WrapperOptions = Readonly<{ flags?: readonly string[]; valued?: readonly string[]; attached?: RegExp }>;
