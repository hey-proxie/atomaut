import type { RepositoryPathRead } from "../../plugins/contracts/code-host-repository-path.types.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { Call } from "../board/fake-board.test.support.types.ts";

/** What the tool needs: the board. */
export type RepositoryFileToolDependencies = Readonly<{ board: BoardClient }>;

/** A range of a file's lines, 1-based and inclusive; `last` is null for "to the end". */
export type LineRange = Readonly<{ first: number; last: number | null }>;

/** How a read is answered: the lines of a file it picks (null for all of them), and whether a listing is answered in full as JSON. */
export type AnswerAsk = Readonly<{ range: LineRange | null; detail: boolean }>;

/** A read of one file of a repository. */
export type FileRead = Extract<RepositoryPathRead, { kind: "file" }>;

/** A read of one folder of a repository. */
export type DirectoryRead = Extract<RepositoryPathRead, { kind: "directory" }>;

/** The repository, path and ref a read names. */
export type Where = Pick<RepositoryPathRead, "repository" | "path" | "ref">;

/** The lines of a file a range picks: the file's lines, the first picked (1-based), the last picked, and whether the range runs to the file's end. */
export type Picked = Readonly<{ lines: readonly string[]; first: number; last: number; toEnd: boolean }>;

/** What one call of the tool answered: its text, whether it is an error, the board calls it sent and what the code host was asked. */
export type RepositoryFileAnswer = Readonly<{ text: string; isError?: boolean; calls: Call[]; asked: readonly unknown[] }>;

/** The error body a route answers with. */
export type RouteErrorBody = { error: string };
