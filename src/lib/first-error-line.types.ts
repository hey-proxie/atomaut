/** What a failed run's log says: the first error line of the step that failed, or why none is quoted. */
export type FirstError = { line: string } | { unread: string };
