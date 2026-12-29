/** What a refusal of Start anyway is worded by: whether an overlap holds the run too, and whether the tracker can remove a relation. */
export type RefusalFacts = Readonly<{ isOverlapped: boolean; canUnlink: boolean }>;

/** What a test's stopped run is given: the worker's deadline, and the file the other run holds. */
export type WaitOptions = Readonly<{ until?: number; path?: string }>;
