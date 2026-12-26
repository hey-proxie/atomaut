/** One read of closed claimed rows, as the fake code host records it: the repository, the aim, and the numbers asked for. */
export type AskedClosedRead = { repo: string; aim: string | undefined; numbers: number[]; };
