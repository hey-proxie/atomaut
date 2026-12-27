/** Runs `systemctl` with the given arguments and returns its standard output. */
export type SystemctlRun = (commandArguments: string[]) => string;
