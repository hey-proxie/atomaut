import type { scopeTick } from "../../work-gate/tick/tick-decisions-and-flags.ts";

/** One order of the work gate: its session, cause, subject and prompt, and the action it asks for. */
export type Order = { session: string, cause: string, subject: string, discriminator: string, causeKey: string, prompt: string, title?: string,
  action?: Record<string, unknown> };

/** A fake of the per-tick reads, deliberately partial: the real ones return more fields than these tests read. */
export type Readings = NonNullable<NonNullable<Parameters<typeof scopeTick>[1]>["readings"]>;

/** A row a repository answers with: its number and title. */
export type RowAnswer = { number: number; title: string };

/** One repository's answers in the fake: its open pull requests (or an error to throw), and its Ready and open rows. */
export type RepositoryAnswers = { prs?: unknown[] | Error, ready?: RowAnswer[], open?: RowAnswer[] };

/** One call the fake executor was given: its arguments, and the repository it was aimed at. */
export type CallRecord = { args: string[], repo: string | undefined };

/** A row known by its number alone. */
export type NumberedRow = { number: number };

/** A ready flip the code host was asked for: the pull request's number, and the repository it names when it is not the primary's. */
export type AskedFlip = { number: number | string; repo?: string };
