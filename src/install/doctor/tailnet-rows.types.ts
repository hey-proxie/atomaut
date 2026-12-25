/** The work a check runs with the process environment set: it resolves to the exit status it returns. */
export type EnvironmentWork = () => Promise<number>;
