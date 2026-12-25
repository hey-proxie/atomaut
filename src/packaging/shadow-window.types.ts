/** The `decide` of a candidate module, run in this process: it takes the tick's args and the environment the child would have. */
export type DecideInProcess = (arguments_: any, environment: NodeJS.ProcessEnv) => unknown;

/** An order as these tests read it: the subject it names. */
export type SubjectOrder = { subject: string };
