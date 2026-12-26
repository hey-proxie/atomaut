import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

/** A release run as the fake code host reports it. */
export type Run = { id: number; event: string; status: string; conclusion: string | null; sha: string; createdAt: string; updatedAt: string; url: string };

/** The fields a test gives to make a release run: the repository, the run number, its conclusion and when it ran. */
export type RunFields = { repo: string; id: number; conclusion: string | null; at: string; status?: string; event?: string };

/** The error a read of a repository's release runs can carry: a log line that names the failure, or a note that the job was unreadable. */
export type ReadError = { line: string } | { unread: string };

/** A job of a release run, as the fake code host holds it. */
export type FailedJob = { id: number; name: string; conclusion: string | null; failedSteps?: string[] };

/** The fake code host's rows world, as the test reaches it through the host. */
export type FakeRowsWorld = { rowsWorld: ReturnType<typeof createFakeCodeHost>["rowsWorld"] };

/** A row of the tracker as the fixtures give it: its number, title, creation time and body. */
export type Item = { number: number; title: string; createdAt: string; body: string };

/** An operation of the fake host that answers nothing. */
export type NullOperation = () => null;

/** An order the health check raises, with the subject it is about, the session it goes to and its prompt. */
export type Order = { subject: string; session: string; prompt: string };

/** Anything that names a subject. */
export type Subjected = { subject: string };

/** A read that names the repository it is about. */
export type RepositoryRead = { repo: string };
