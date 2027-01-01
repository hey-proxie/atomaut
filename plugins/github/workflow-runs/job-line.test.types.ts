/** What a test has GitHub answer a reading of the job line with. */
export type Answers = Readonly<{
  repositories?: unknown;
  runs?: (repository: string, status: string, page: number) => unknown;
  suite?: (id: string) => unknown;
  errors?: unknown;
}>;
