/**
 * What this command asks of the code host (A11-160, step 5): the GitHub plugin's `rows`, which run `gh` themselves. `run` is optional everywhere below: a caller that has not moved (the gate's
 * arming port, the sweep, the outside home) hands its own executor, with its identity and call census, and one that has hands none. It is `(args) => stdout`, throwing as `gh` fails.
 */
export type Run = (ghArguments: string[]) => string;
