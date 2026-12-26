/** The work a check runs with the process environment set: it resolves to the exit status it returns. */
export type EnvironmentWork = () => Promise<number>;

/** Runs `work` with `tailscale` answered in the test's process, and answers what it answers. */
export type OnTailnet = (work: () => Promise<number>) => Promise<number>;
