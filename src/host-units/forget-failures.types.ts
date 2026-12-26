/** Runs `systemctl` with the arguments given, and answers what it printed. */
export type Systemctl = (arguments_: string[]) => string;
