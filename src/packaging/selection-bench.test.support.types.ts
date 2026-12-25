/** The acts the merges are made with, on a repository whose `main` holds `BENCH_FILES`. */
export interface BenchRepository {
  write: (path: string, text: string) => void;
  /** Commit what was written on a new branch `name` off `main`. */
  commitOn: (name: string, message: string) => void;
  /** Merge the branch `name` into `main` with a merge commit. */
  mergeIntoMain: (name: string) => void;
}
