import type { ciRun } from "./fixture.ts";

/** The jobs a test gives a run, by its repository. */
export type JobsOfRepository = (repository: string) => ReturnType<typeof ciRun>["jobList"];

/** What a test lays over a pull request's feedback, by its repository. */
export type FeedbackOver = (repository: string) => object;
