// @ts-check
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The most lessons one repository's file keeps: the most recently confirmed. */
export const LESSONS_MAX = 15;

/** How long a lesson lives with no retro re-confirming it: 30 days. */
export const LESSON_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** The most runs one lesson cites: its newest. */
export const LESSON_RUNS_MAX = 10;

/**
 * One lesson: its id, its one-line text, the runs it cites, when it was first written and when a retro last found it again. Each run is written `<key>@<ms>`, the outcome record's `run`, so a person can check the lesson against them.
 */
export type Lesson = Readonly<{ id: string; text: string; runs: readonly string[]; since: number; confirmedAt: number }>;

/** A repository's lessons file. */
export type LessonsFile = Readonly<{ v: 1; repo: string; lessons: readonly Lesson[] }>;

/** What one retro proposes for a repository: a lesson it found again (`id` names an existing one), or a new one (no `id`), with the runs it read it in. */
export type Proposal = Readonly<{ id?: string; text: string; runs: readonly string[] }>;

/**
 * The folder of every repository's lessons.
 * @param stateDir the board's state directory, which holds the tickets' folder
 */
export const lessonsDir = (stateDir: string): string => join(stateDir, "tickets", "lessons");

/**
 * The lessons file of `repo`: its name kept readable, and a `/` (an `owner/name`) made safe for one file name. A repository's lessons are only ever in its own file.
 * @param stateDir the board's state directory
 * @param repo the repository, as `owner/name`
 */
export const lessonsPath = (stateDir: string, repo: string): string => join(lessonsDir(stateDir), `${encodeURIComponent(repo)}.json`);

/**
 * The repositories that have a lessons file, sorted. A file whose name is not one {@link lessonsPath} writes is no repository's.
 * @param stateDir the board's state directory
 */
export function reposWithLessons(stateDir: string): string[] {
  const dir = lessonsDir(stateDir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.endsWith(".json")).flatMap((name) => repoOfFile(name.slice(0, -".json".length))).sort();
}

/**
 * The repository a lessons file's name stands for, or none for a name that is not one `lessonsPath` writes: a stray file stops no repository's retro. PURE.
 * @param name the file's name without its `.json` ending
 */
function repoOfFile(name: string): string[] {
  try {
    return [decodeURIComponent(name)];
  } catch {
    return [];
  }
}

/** The longest a lesson's text is: one line a brief carries, not a document. The retro cuts a model's text to it, and a person's edit over it is refused. */
export const LESSON_TEXT_MAX = 300;

/** Why an edit or a delete was refused: the lesson or its repository is not there, or the text is not one a lesson may hold. The route answers it as the page's sentence. */
export class LessonRefusal extends Error {}

/**
 * A person's edit of lesson `id` of `repo`: its text becomes `text`, made one line; its runs and dates are kept. Answers the repository's lessons after it.
 * @param stateDir the board's state directory
 * @param repo the repository, as `owner/name`
 * @param edit the lesson's id, and its new text
 * @param edit.id the lesson's id
 * @param edit.text the lesson's new text, as the person typed it
 */
export function editLesson(stateDir: string, repo: string, edit: { id: string; text: string }): readonly Lesson[] {
  const { id, text } = edit;
  const line = lessonTextOf(text);
  return changeLesson({ stateDir, repo, id, change: (lesson) => ({ ...lesson, text: line }) });
}

/** A change of one lesson: the board, the repository, the lesson, and what it becomes (null drops it). */
type LessonChange = Readonly<{ stateDir: string; repo: string; id: string; change: (lesson: Lesson) => Lesson | null }>;

/**
 * `repo`'s lessons with lesson `id` changed by `change`, written. Throws a {@link LessonRefusal} when the repository has no such lesson.
 * @param target the board's state directory, the repository, the lesson to change, and what it becomes
 * @param target.stateDir the board's state directory
 * @param target.repo the repository, as `owner/name`
 * @param target.id the lesson to change
 * @param target.change what the lesson becomes, or null to drop it
 */
function changeLesson({ stateDir, repo, id, change }: LessonChange): readonly Lesson[] {
  const lessons = readableLessons(stateDir, repo);
  const found = lessons.find((lesson) => lesson.id === id);
  if (found === undefined) throw new LessonRefusal(`${repo} has no lesson ${id}: it may have expired, or been deleted`);
  const changed = change(found);
  const next = lessons.flatMap((lesson) => (lesson.id !== id ? [lesson] : changed === null ? [] : [changed]));
  writeLessons(stateDir, repo, next);
  return next;
}

/**
 * Write `repo`'s lessons, whole, through a temporary file, so a reader never sees half of one.
 * @param stateDir the board's state directory
 * @param repo the repository, as `owner/name`
 * @param lessons the lessons the file will hold
 */
export function writeLessons(stateDir: string, repo: string, lessons: readonly Lesson[]): void {
  mkdirSync(lessonsDir(stateDir), { recursive: true });
  const path = lessonsPath(stateDir, repo);
  const file: LessonsFile = { v: 1, repo, lessons };
  writeFileSync(`${path}.tmp`, `${JSON.stringify(file, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

/**
 * `repo`'s lessons for a change, or a {@link LessonRefusal} naming why its file cannot be read: a person's edit is never written over a file the board cannot read.
 * @param stateDir the board's state directory
 * @param repo the repository, as `owner/name`
 */
function readableLessons(stateDir: string, repo: string): readonly Lesson[] {
  try {
    return readLessons(stateDir, repo);
  } catch (error) {
    throw new LessonRefusal(`${repo}'s lessons cannot be changed: ${(error as Error).message}`);
  }
}

/**
 * `repo`'s lessons, or none when it has no file yet. Throws naming the file when it is not a lessons file. An unreadable file is an error, never empty, since the retro would otherwise overwrite a person's lessons with none.
 * @param stateDir the board's state directory
 * @param repo the repository, as `owner/name`
 */
export function readLessons(stateDir: string, repo: string): readonly Lesson[] {
  const path = lessonsPath(stateDir, repo);
  if (!existsSync(path)) return [];
  const value = parsedLessonsFile(path);
  if (!isLessonsFile(value)) throw new Error(`${path} is not a lessons file`);
  return value.lessons;
}

function parsedLessonsFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${path} is not JSON: ${(error as Error).message}`);
  }
}

/** `text` as a lesson holds it: one line, trimmed. Throws a {@link LessonRefusal} for an empty text or one over {@link LESSON_TEXT_MAX}. PURE. */
function lessonTextOf(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line === "") throw new LessonRefusal("a lesson needs some text; delete it to drop it");
  if (line.length > LESSON_TEXT_MAX) throw new LessonRefusal(`a lesson is one line of at most ${LESSON_TEXT_MAX} characters, not ${line.length}`);
  return line;
}

/**
 * A person's delete of lesson `id` of `repo`. Answers the repository's lessons after it.
 * @param stateDir the board's state directory
 * @param repo the repository, as `owner/name`
 * @param id the lesson to drop
 */
export function deleteLesson(stateDir: string, repo: string, id: string): readonly Lesson[] {
  return changeLesson({ stateDir, repo, id, change: () => null });
}

/**
 * The lessons after a retro at `now`: each proposal that names an existing lesson re-confirms it (its text is kept, since a person may have edited it, and its runs gain the new ones); each that
 * names none is a new lesson with id `newId(n)`; then every lesson not confirmed within {@link LESSON_TTL_MS} is dropped, and of the rest the {@link LESSONS_MAX} most recently confirmed are
 * kept, the one citing more runs winning a tie. A retro drops an unconfirmed lesson even when it read nothing for the repository. PURE.
 * @param existing the repository's lessons before the retro
 * @param proposals what the retro found, each with the lesson it names or none for a new one
 * @param retro the time of the retro, and the id of each new lesson
 * @param retro.now the time of the retro
 * @param retro.newId the id of the nth new lesson
 */
export function mergeLessons(existing: readonly Lesson[], proposals: readonly Proposal[], retro: { now: number; newId: (n: number) => string }): Lesson[] {
  const { now, newId } = retro;
  const byId = new Map(existing.map((lesson) => [lesson.id, lesson]));
  const added: Lesson[] = [];
  for (const proposal of proposals) {
    const found = proposal.id === undefined ? undefined : byId.get(proposal.id);
    if (found === undefined) added.push({ id: newId(added.length), text: proposal.text, runs: newestRuns(proposal.runs), since: now, confirmedAt: now });
    else byId.set(found.id, { ...found, runs: newestRuns([...found.runs, ...proposal.runs]), confirmedAt: now });
  }
  return keptLessons([...byId.values(), ...added], now);
}

function keptLessons(lessons: readonly Lesson[], now: number): Lesson[] {
  return lessons
    .filter((lesson) => now - lesson.confirmedAt < LESSON_TTL_MS)
    .sort((a, b) => b.confirmedAt - a.confirmedAt || b.runs.length - a.runs.length)
    .slice(0, LESSONS_MAX);
}

/** `runs` without repeats, the last {@link LESSON_RUNS_MAX} of them. PURE. */
function newestRuns(runs: readonly string[]): string[] {
  return [...new Set(runs)].slice(-LESSON_RUNS_MAX);
}

function isLessonsFile(value: unknown): value is LessonsFile {
  if (value === null || typeof value !== "object") return false;
  const file = value as Record<string, unknown>;
  return file.v === 1 && typeof file.repo === "string" && Array.isArray(file.lessons) && file.lessons.every(isLesson);
}

function isLesson(value: unknown): value is Lesson {
  if (value === null || typeof value !== "object") return false;
  const lesson = value as Record<string, unknown>;
  return typeof lesson.id === "string" && typeof lesson.text === "string" && Array.isArray(lesson.runs) && lesson.runs.every((run) => typeof run === "string")
    && typeof lesson.since === "number" && typeof lesson.confirmedAt === "number";
}
