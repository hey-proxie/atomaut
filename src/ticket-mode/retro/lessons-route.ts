// @ts-check
import type { Json } from "../board-routes/local-http.types.ts";
import type { LessonsBoard, LessonsRequest, LessonsView, LessonTextBody, RepositoryLessonsView, UnreadableLessons } from "./lessons-route.types.ts";
import { deleteLesson, editLesson, LessonRefusalError, readLessons, reposWithLessons } from "./lessons-store.ts";

export const LESSONS_PATH = "/api/lessons";
export const LESSON_EDIT_PATH = "/api/lessons/edit";
export const LESSON_DELETE_PATH = "/api/lessons/delete";

/**
 * The Lessons routes, or undefined when the request names none of them. Each change answers the list after it, and the next brief reads the file again, so it carries the edit, or no lesson.
 * @param board the state folder, and whether `tickets.lessons` is on
 * @param request the request's method, path and JSON body
 * @param request.method the request's HTTP method
 * @param request.path the request's path
 * @param request.body the request's JSON body
 */
export function lessonsRoute(board: LessonsBoard, request: LessonsRequest): [number, unknown] | undefined {
  const { method, path, body } = request;
  if (method === "GET" && path === LESSONS_PATH) return [200, lessonsView(board)];
  if (!isLessonChangeRoute(method, path)) return undefined;
  const refusal = refusalOfLessonChange(board, path, body);
  if (refusal !== undefined) return [400, { error: refusal.message }];
  return [200, lessonsView(board)];
}

function isLessonChangeRoute(method: string, path: string): boolean {
  return method === "POST" && (path === LESSON_EDIT_PATH || path === LESSON_DELETE_PATH);
}

function refusalOfLessonChange(board: LessonsBoard, path: string, body: Json): LessonRefusalError | undefined {
  try {
    applyLessonChange(board, path, body);
    return undefined;
  } catch (error) {
    if (!(error instanceof LessonRefusalError)) throw error;
    return error;
  }
}

function applyLessonChange(board: LessonsBoard, path: string, body: Json): void {
  const repository = named(body, "repo");
  const id = named(body, "id");
  if (path === LESSON_EDIT_PATH) editLesson(board.stateDir, repository, { id, text: lessonTextOf({ text: body.text }) });
  else deleteLesson(board.stateDir, repository, id);
}

function lessonTextOf({ text }: LessonTextBody): string {
  if (typeof text !== "string") throw new LessonRefusalError("text must be the lesson's new text");
  return text;
}

/**
 * The `field` of a request's body, a string that is not empty, or a refusal naming it.
 * @param body the request's JSON body
 * @param field the name of the body field that must hold the string
 */
function named(body: Json, field: string): string {
  const value = body[field];
  if (typeof value !== "string" || value === "") throw new LessonRefusalError(`${field} must name the lesson's ${field === "repo" ? "repository" : field}`);
  return value;
}

/**
 * Every repository's lessons, read now. It lists them whether or not `tickets.lessons` is on, so a person can check what the retro wrote before the key is turned on. A file that cannot be read is named in `unreadable`, never shown as empty, and an edit of it is refused rather than written over it.
 * @param board the state folder, and whether `tickets.lessons` is on
 * @param board.stateDir the state folder the lesson files sit in
 * @param board.on whether briefs carry lessons now
 */
export function lessonsView({ stateDir, on }: LessonsBoard): LessonsView {
  const repos: RepositoryLessonsView[] = [];
  const unreadable: UnreadableLessons[] = [];
  for (const repository of reposWithLessons(stateDir)) {
    try {
      repos.push({ repo: repository, lessons: readLessons(stateDir, repository) });
    } catch (error) {
      unreadable.push({ repo: repository, error: (error as Error).message });
    }
  }
  return { on, repos, unreadable };
}
