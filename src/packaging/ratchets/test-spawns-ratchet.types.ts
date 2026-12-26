/** The shape of a baseline file: the test files it lists, in order. */
export type BaselineFile = { files: string[] };

/** What a baseline gained against its base: the files it added, and how the change was judged. */
export type BaselineGrowth = { grown: string[]; judged: string };
