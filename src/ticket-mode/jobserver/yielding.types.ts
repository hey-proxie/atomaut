/** Whether the `program`, with the `words` it is given, is a command of one kind. */
export type Recognised = (program: string, words: readonly string[]) => boolean;
