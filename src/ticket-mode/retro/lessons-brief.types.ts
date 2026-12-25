import type { Lesson } from "./lessons-store.types.ts";

/** One repository's lessons, as a brief names them. */
export type RepositoryLessons = Readonly<{ repo: string; lessons: readonly Lesson[] }>;

/** What the brief reads its lessons from: the state directory, the repositories a run works in, and the log that says what was left out. */
export type BriefLessonsOptions = Readonly<{ stateDir: string; repos: readonly (string | null | undefined)[]; log: (line: string) => void }>;
