/**
 * One lesson: its id, its one-line text, the runs it cites, when it was first written and when a retro last found it again. Each run is written `<key>@<ms>`, the outcome record's `run`, so a person can check the lesson against them.
 */
export type Lesson = Readonly<{ id: string; text: string; runs: readonly string[]; since: number; confirmedAt: number }>;

/** A repository's lessons file. */
export type LessonsFile = Readonly<{ v: 1; repo: string; lessons: readonly Lesson[] }>;

/** What one retro proposes for a repository: a lesson it found again (`id` names an existing one), or a new one (no `id`), with the runs it read it in. */
export type Proposal = Readonly<{ id?: string; text: string; runs: readonly string[] }>;

/** A change of one lesson: the board, the repository, the lesson, and what it becomes (null drops it). */
export type LessonChange = Readonly<{ stateDir: string; repo: string; id: string; change: (lesson: Lesson) => Lesson | null }>;

/** The change one lesson edit makes: the lesson's id and its new text. */
export type LessonEdit = { id: string; text: string };

/** The time a retro runs at, and the source of the ids of the lessons it adds. */
export type RetroClock = { now: number; newId: (sequence: number) => string };
