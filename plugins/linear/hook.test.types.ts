/** The writer mark a test run is given: whether it is a writer, the tools it may use, and the tickets it created. */
export type WriterMark = { writer: boolean; grants: string[]; created: string[] | null };
