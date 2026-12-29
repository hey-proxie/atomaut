/**
 * What GitHub answers with, cut to the fields the messaging code reads, with the types GitHub documents for them. An answer is checked once, by `answerOf`
 * (`stall.ts`): there is something to read. A field a reader depends on is checked where it is read.
 */

/** A label, as REST lists it on an issue. */
export type LabelAnswer = { name?: string };

/** An issue of the REST issues listing, which a pull request is one of too. */
export type IssueAnswer = {
  number: number; state: string; labels?: (LabelAnswer | string)[]; pull_request?: object; body?: string; comments?: number;
  closed_at?: string; html_url?: string;
};

/** A pull request as REST gives it. */
export type PullAnswer = { number: number; state: string; merged_at?: string; html_url?: string };

/** One annotation of a check run. */
export type AnnotationAnswer = { message?: string };

/** A workflow run as REST gives it, with the annotations `readCiRuns` adds. */
export type RunAnswer = {
  id?: number; name?: string; status?: string; conclusion?: string; html_url?: string; updated_at?: string; created_at?: string; head_sha?: string;
  annotations?: AnnotationAnswer[];
};

/** The answer that lists runs. */
export type RunsAnswer = { workflow_runs?: RunAnswer[] };

/** One job of a run. */
export type JobAnswer = { id: number; conclusion?: string };

/** The answer that lists a run's jobs. */
export type JobsAnswer = { jobs?: JobAnswer[] };

/** A comment on an issue. */
export type CommentAnswer = { body: string; html_url: string; created_at: string; user?: { login?: string } };

/** A release as REST gives it. */
export type ReleaseAnswer = {
  tag_name: string; published_at?: string; created_at?: string; body?: string; html_url?: string; draft?: boolean; prerelease?: boolean;
};

/** A row of a connection read: what `gh issue list` and `gh pr list` call its fields. */
export type ListedRow = { number?: number; updatedAt?: string; mergedAt?: string };

/** Whether an answer is of one shape. */
export type AnswerCheck<Shape> = (value: unknown) => value is Shape;
