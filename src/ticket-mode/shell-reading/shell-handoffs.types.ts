/** Text a program is given to run as a script, whether it runs it on another machine, and the word of the command that `text` holds along with others, which is thereby read too. */
export type Given = Readonly<{ text: string; remote: boolean; holds?: string }>;

/** The script a program that runs what it is given runs out of its arguments. */
export type RunnerScript = (arguments_: readonly string[]) => string;

/** Where an option first stands in a command's words, from the place given on, or -1. */
export type OptionFinder = (option: RegExp, from: number) => number;

/** A reader of a command's words whose reads a test counts. */
export type WordReader = (words: readonly string[]) => unknown;

/** A shape of long command, written out with a number of repeats. */
export type CommandShape = Readonly<{ name: string; of: (times: number) => string }>;

/** The script the program at the place `at` of a command's words is handed, with no text when it is handed none. */
export type ScriptReader = (at: number) => Given;
