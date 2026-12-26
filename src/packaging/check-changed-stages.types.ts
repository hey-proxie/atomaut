/** The body of a stage that runs in this process: it writes to the output it is given and returns the status it ends with. */
export type InlineStageRun = (out: number) => number;

/** What a stage reads as it starts. */
export type Reading = () => boolean;
