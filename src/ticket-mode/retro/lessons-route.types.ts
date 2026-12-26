import type { Json } from "../board-routes/local-http.types.ts";
import type { Lesson } from "./lessons-store.types.ts";
/** One repository's lessons, or why its file cannot be read. */
export type RepositoryLessonsView = Readonly<{ repo: string; lessons: readonly Lesson[] }>;

/** What `GET /api/lessons` answers: whether briefs carry lessons now, each repository's lessons, and the files that cannot be read. */
export type LessonsView = Readonly<{ on: boolean; repos: readonly RepositoryLessonsView[]; unreadable: readonly UnreadableLessons[] }>;

/** What the routes need of the board: its state folder, and whether `tickets.lessons` is on. */
export type LessonsBoard = Readonly<{ stateDir: string; on: boolean }>;

/** The request the lessons routes take: its HTTP method, its path and its JSON body. */
export type LessonsRequest = { method: string; path: string; body: Json };

/** The body of a lesson edit: the lesson's new text, as the request sent it. */
export type LessonTextBody = { text: unknown };

/** A repository whose lessons file cannot be read: its name and why it cannot be. */
export type UnreadableLessons = Readonly<{ repo: string; error: string }>;
