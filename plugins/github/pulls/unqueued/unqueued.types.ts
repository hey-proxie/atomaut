/** The check list of a pull request's head, and whether GitHub holds more of it than was read. */
export type CheckListPage = Readonly<{ checks: Record<string, unknown>[]; hasNextPage: boolean }>;

/** Whether GitHub holds more checks of a head than the read took. */
export type CheckReadOptions = Readonly<{ hasNextPage: boolean }>;

/** A fake `gh` answer: the text it prints. */
export type GhAnswer = () => string;
