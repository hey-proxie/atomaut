import type { MajorUpdate } from "./classify.types.ts";
import type { Filing } from "./request.types.ts";

/** What every request is built from for a major: where it is filed, the update, the repository (`owner/name`) and the pull request's address, branch and body. */
export type MajorFacts = Filing & Readonly<{ repository: string; url: string; headRefName: string; body: string; update: MajorUpdate }>;

/** A failing job of a red group: its name and the lines of its log that name the failure, which may be none. */
export type FailingJob = Readonly<{ name: string; detailsUrl: string | null; lines: readonly string[] }>;

/** What a request is built from for a red group. */
export type RedGroupFacts = Filing & Readonly<{ repository: string; url: string; headRefName: string; group: string; head: string; jobs: readonly FailingJob[] }>;

/** The facts a changelog link is looked for in: the pull request's body, the major it moves, and its repository. */
export type ChangelogFacts = Readonly<{ body: string; update: MajorUpdate; repository: string }>;
