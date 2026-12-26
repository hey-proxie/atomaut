/** Text a program is given to run as a script, and whether it runs it on another machine. */
export type Given = Readonly<{ text: string; remote: boolean }>;

/** The script a program that runs what it is given runs out of its arguments. */
export type RunnerScript = (arguments_: readonly string[]) => string;
