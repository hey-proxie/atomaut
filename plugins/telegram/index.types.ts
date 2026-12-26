/** The part of a fetch call's init a test fake reads: its JSON body. */
export type FakeFetchInit = { body: string };

/** A line of output: a function that writes one line for the chairman or the log. */
export type LinePrinter = (line: string) => void;
