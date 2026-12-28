/** A trial on the host: what the tests of each copy `wait` with, how many functions there are to break, and whether the copies are looked at. */
export type HostTrial = Readonly<{ wait: string; functions: number; isLooked: boolean }>;
