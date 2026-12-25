// @ts-check
/**
 * Nothing here checks the `tickets.lessons` setting: `lessonsFor` in `pool-prepare.ts` does, before it calls this module.
 */
import { type Lesson, readLessons } from "./lessons-store.ts";

/** One repository's lessons, as a brief names them. */
export type RepositoryLessons = Readonly<{ repo: string; lessons: readonly Lesson[] }>;

/**
 * The lessons of each of `repos`, in their order and once each, for a run starting now: a repository with no lessons or no file is left out. A file that cannot be read is said through `log`
 * and left out.
 * The files are read at each start, so a person's edit or delete is in the next brief. A run is never stopped for want of its lessons.
 * @param options the state directory, the repositories and the log
 * @param options.stateDir the directory that holds the lessons files
 * @param options.repos the repositories the run works in; a missing or empty name is skipped
 * @param options.log writes the line that says a file was left out
 */
export function briefLessons({ stateDir, repos, log }: Readonly<{ stateDir: string; repos: readonly (string | null | undefined)[]; log: (line: string) => void }>): RepositoryLessons[] {
  const named = [...new Set(repos.filter((repository): repository is string => typeof repository === "string" && repository !== ""))];
  return named.flatMap((repository) => {
    try {
      const lessons = readLessons(stateDir, repository);
      return lessons.length === 0 ? [] : [{ repo: repository, lessons }];
    } catch (error) {
      log(`the lessons of ${repository} are left out of the brief: ${(error as Error).message}`);
      return [];
    }
  });
}

/**
 * One lesson as a brief's bullet: its text, then the runs it cites. PURE.
 * @param lesson the lesson to write as a bullet
 * @param lesson.text the lesson's text
 * @param lesson.runs the runs it cites
 */
const lessonLine = ({ text, runs }: Lesson): string => `- ${text} (runs: ${runs.join(", ")})`;

/**
 * The brief's section of lessons, or nothing when there are none. `reader` names who reads it, "worker" or "planner", for the sentence on what a lesson is worth beside the ticket. PURE.
 * @param found the lessons of each repository, from `briefLessons`
 * @param reader who reads the brief: a worker checks its change, a planner its plan
 */
export function lessonsText(found: readonly RepositoryLessons[], reader: "worker" | "planner"): string {
  if (found.length === 0) return "";
  const work = reader === "worker" ? "your change" : "your plan";
  return `
## Lessons from earlier runs

The board's daily retro read the recent runs in ${found.length === 1 ? "this repository" : "these repositories"} and found these causes recurring: reviewer findings, red checks, rounds at the cap and runs handed to a person. Each cites the runs (\`<ticket>@<start>\`) it came from, and a person may have edited it. Check ${work} against each one that applies. A lesson is advice, not a decision: where one disagrees with the ticket's Decisions, the plan or the repository's own rules, those win.
${found.map(({ repo, lessons }) => `\n### ${repo}\n\n${lessons.map(lessonLine).join("\n")}\n`).join("")}`;
}
