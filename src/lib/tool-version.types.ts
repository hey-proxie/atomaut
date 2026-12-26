/** A git command in a checkout: its arguments in, its standard output out. */
export type GitCall = (arguments_: string[]) => string;
